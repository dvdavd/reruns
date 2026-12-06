"""Finding and correcting an MP4 audio track labelled with the wrong sample rate.

Twitch splices a 48 kHz pre-roll ad onto a stream that may be 44.1 kHz. In the
transport stream every AAC frame carries its own rate, but MP4 holds one for
the whole track, and a stream copy takes it from the first frame: the ad's. A
broadcast labelled 48 kHz plays each 44.1 kHz frame short with a gap after it.

Encoding the audio again fixed that but cost a generation of quality on every
recording. The frames are fine as they are; only the label is wrong, and it is
a few bits in the track's sample description. Correcting it there keeps every
packet's timestamp, so the stream after the ad stays in sync. The ad itself
then plays at the wrong speed, which does not matter: it is a silent
placeholder. Rewriting the frames' own headers and muxing them again was tried
first and gave the audio new timestamps, so everything after the ad ran late
by about a tenth of the ad's length.

Everything is read from the moov box, so no decoding and no pass over the
media itself: a frame count and the track's duration are enough to tell what
rate the frames really are.
"""

import struct
from pathlib import Path

# The AudioSpecificConfig's sampling-frequency table, by index.
SAMPLE_RATES = (96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050,
                16000, 12000, 11025, 8000, 7350)
# AAC-LC: 1024 samples to a frame. HE-AAC doubles the output rate behind the
# same frames, so a count would read as half the rate; those are left alone.
AAC_LC = 2
SAMPLES_PER_FRAME = 1024
# The frames after the ad must disagree with the label by most of the 44.1/48
# gap before it is changed.
MISMATCH = 0.03
# The rate is measured after the run of frames at the labelled rate, which is
# the ad. A whole-track average could not tell a recording that is mostly ad
# from a healthy one: a 44 s Ashens capture, 30 s of it ad, averaged 46.7 kHz.
# The first frames after it are left out, since the splice leaves a gap there
# (95 ms in that capture) or a few frames a tick long. Fewer than about a
# second's worth after that are too few to go by, and the whole track is
# measured instead.
SPLICE_FRAMES = 8
MINIMUM_FRAMES = 44
CONTAINERS = {b"moov", b"trak", b"mdia", b"minf", b"stbl"}


def _boxes(data: bytes, start: int, end: int):
    """(type, payload start, box end) for each box between start and end."""
    while start + 8 <= end:
        size, kind = struct.unpack_from(">I4s", data, start)
        header = 8
        if size == 1:
            size, header = struct.unpack_from(">Q", data, start + 8)[0], 16
        elif size == 0:
            size = end - start
        if size < header or start + size > end:
            return
        yield kind, start + header, start + size
        start += size


def _descriptor(data: bytes, at: int) -> tuple[int, int, int]:
    """An MPEG-4 descriptor's tag, payload start and payload end."""
    tag, at, length = data[at], at + 1, 0
    for _ in range(4):
        byte = data[at]
        at += 1
        length = (length << 7) | (byte & 0x7F)
        if not byte & 0x80:
            break
    return tag, at, at + length


def _audio_config(data: bytes, start: int, end: int) -> int | None:
    """Where the AudioSpecificConfig starts inside an esds box's payload."""
    tag, at, stop = _descriptor(data, start + 4)
    if tag != 0x03:
        return None
    flags = data[at + 2]
    at += 3
    if flags & 0x80:
        at += 2
    if flags & 0x40:
        at += 1 + data[at]
    if flags & 0x20:
        at += 2
    while at < stop:
        tag, payload, after = _descriptor(data, at)
        if tag == 0x04:
            inner = payload + 13
            while inner < after:
                tag, config, next_at = _descriptor(data, inner)
                if tag == 0x05:
                    return config
                inner = next_at
            return None
        at = after
    return None


def _find_track(data: bytes, start: int, end: int, track: dict) -> dict | None:
    """The first sound track's frame count, duration and rate fields."""
    for kind, payload, box_end in _boxes(data, start, end):
        if kind == b"trak":
            found: dict = {}
            _find_track(data, payload, box_end, found)
            if found.get("sound") and "config" in found:
                return found
        elif kind in CONTAINERS:
            if (result := _find_track(data, payload, box_end, track)) is not None:
                return result
        elif kind == b"hdlr":
            track["sound"] = data[payload + 8:payload + 12] == b"soun"
        elif kind == b"mdhd":
            if data[payload] == 1:
                timescale, duration = struct.unpack_from(">IQ", data, payload + 20)
            else:
                timescale, duration = struct.unpack_from(">II", data, payload + 12)
            track["timescale"], track["duration"] = timescale, duration
        elif kind == b"stts":
            count = struct.unpack_from(">I", data, payload + 4)[0]
            track["stts"] = [struct.unpack_from(">II", data, payload + 8 + 8 * entry)
                             for entry in range(count)]
        elif kind == b"stsz":
            track["frames"] = struct.unpack_from(">I", data, payload + 8)[0]
        elif kind == b"stsd":
            for entry, entry_payload, entry_end in _boxes(data, payload + 8, box_end):
                if entry != b"mp4a":
                    continue
                # The sound sample entry's own 16.16 rate, 24 bytes in.
                track["entry_rate"] = entry_payload + 24
                for child, child_payload, child_end in _boxes(data, entry_payload + 28,
                                                              entry_end):
                    if child == b"esds":
                        config = _audio_config(data, child_payload, child_end)
                        if config is not None:
                            track["config"] = config
    return None


def _moov(path: Path) -> tuple[int, bytes] | None:
    """The moov box's offset in the file and its bytes."""
    with path.open("rb") as file:
        offset = 0
        while header := file.read(16):
            if len(header) < 8:
                return None
            size, kind = struct.unpack_from(">I4s", header)
            if size == 1 and len(header) == 16:
                size = struct.unpack_from(">Q", header, 8)[0]
            elif size == 0:
                size = path.stat().st_size - offset
            if size < 8:
                return None
            if kind == b"moov":
                file.seek(offset)
                return offset, file.read(size)
            offset += size
            file.seek(offset)
    return None


def _inspect(path: Path) -> tuple[int, bytes, dict] | None:
    found = _moov(path)
    if found is None:
        return None
    offset, data = found
    track = _find_track(data, 0, len(data), {})
    if not track or not all(key in track for key in ("timescale", "duration", "frames")):
        return None
    return offset, data, track


def _after_the_ad(track: dict, labelled: int) -> tuple[int, int]:
    """The frame count and duration, in the track's ticks, of the frames
    after the opening run at the labelled rate and the splice that ends it;
    the whole track's when there are too few of those to measure."""
    expected = round(SAMPLES_PER_FRAME * track["timescale"] / labelled)
    entries = track.get("stts", [])
    start = 0
    while start < len(entries) and entries[start][1] == expected:
        start += 1
    frames = ticks = 0
    skip = SPLICE_FRAMES
    for count, delta in entries[start:]:
        kept = max(0, count - skip)
        skip = max(0, skip - count)
        frames += kept
        ticks += kept * delta
    if frames < MINIMUM_FRAMES or not ticks:
        return track["frames"], track["duration"]
    return frames, ticks


def mislabelled_rate(path: Path) -> tuple[int, int] | None:
    """(labelled rate, the frames' real rate) when an AAC-LC track in an MP4
    says one rate and its frames run at another; otherwise None."""
    try:
        found = _inspect(path)
    except (OSError, struct.error, IndexError):
        return None
    if found is None:
        return None
    _, data, track = found
    if (config := track.get("config")) is None:
        return None
    kind, index = data[config] >> 3, ((data[config] & 0x07) << 1) | (data[config + 1] >> 7)
    if kind != AAC_LC or index >= len(SAMPLE_RATES) or not track["duration"]:
        return None
    labelled = SAMPLE_RATES[index]
    frames, ticks = _after_the_ad(track, labelled)
    actual = frames * SAMPLES_PER_FRAME * track["timescale"] / ticks
    if abs(actual / labelled - 1) < MISMATCH:
        return None
    nearest = min(SAMPLE_RATES, key=lambda rate: abs(actual / rate - 1))
    return (labelled, nearest) if nearest != labelled else None


def relabel_rate(path: Path, rate: int) -> bool:
    """Write a new sample rate into an MP4's first sound track, in place.
    Returns whether there was one to write it into.

    Only the rate fields change: no box changes size, so nothing else in the
    file moves."""
    found = _inspect(path)
    if found is None or "config" not in found[2]:
        return False
    offset, data, track = found
    index = SAMPLE_RATES.index(rate)
    config = track["config"]
    first = (data[config] & 0xF8) | (index >> 1)
    second = (data[config + 1] & 0x7F) | ((index & 1) << 7)
    with path.open("r+b") as file:
        file.seek(offset + config)
        file.write(bytes((first, second)))
        if "entry_rate" in track and rate < 1 << 16:
            file.seek(offset + track["entry_rate"])
            file.write(struct.pack(">I", rate << 16))
    return True
