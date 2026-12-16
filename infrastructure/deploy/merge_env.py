"""Update an .env file with KEY=VALUE lines on stdin. Values are never printed.

Keys on stdin replace the value in the file; every other line (generated passwords, comments) is kept.
"""
import os
import sys


def merge(text: str, updates: dict) -> str:
    left = dict(updates)
    lines = []
    for line in text.splitlines():
        key = line.split("=", 1)[0]
        lines.append(f"{key}={left.pop(key)}" if key in left and not line.startswith("#") else line)
    lines += [f"{key}={value}" for key, value in left.items()]
    return "\n".join(lines) + "\n"


if __name__ == "__main__":
    path = sys.argv[1]
    incoming = dict(line.rstrip("\r\n").split("=", 1) for line in sys.stdin if "=" in line)
    with open(path, encoding="utf-8") as handle:
        merged = merge(handle.read(), incoming)
    temporary = path + ".tmp"
    with open(os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w", encoding="utf-8") as handle:
        handle.write(merged)
    os.replace(temporary, path)
    print("Set from the laptop: " + (", ".join(sorted(incoming)) or "nothing (no Gemini/SMTP values found)"))
