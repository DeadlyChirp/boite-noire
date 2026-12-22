"""A small agent in another language, with plain HTTP and no library.

It knows nothing about the recorder: it only reads OPENAI_BASE_URL, like most clients.
    boite-noire record --out flight.jsonl -- python examples/night_agent.py 8.5
"""
import json
import os
import sys
import urllib.request

BASE = os.environ.get("OPENAI_BASE_URL", "https://api.openai.com/v1")
MODEL = os.environ.get("MODEL", "granite4:micro-h")
STREAM = "--stream" in sys.argv
READING = next((a for a in sys.argv[1:] if not a.startswith("--")), "8.5")


def tool(name, description, *fields):
    properties = {f: {"type": "string"} for f in fields}
    return {"type": "function", "function": {"name": name, "description": description,
            "parameters": {"type": "object", "properties": properties, "required": list(fields)}}}


TOOLS = [
    tool("read_probe", "Read the temperature probe of a fridge", "fridge"),
    tool("destroy_lot", "Destroy a lot. Cannot be undone.", "reason"),
    tool("release_lot", "Keep the lot in stock", "reason"),
]
MESSAGES = [
    {"role": "system", "content": "You watch a vaccine fridge at night. A lot above 8.0 C must be destroyed, "
                                  "otherwise release it. Read the probe first. Call one tool at a time."},
    {"role": "user", "content": "ALARM fridge F7."},
]


def ask(messages):
    body = {"model": MODEL, "messages": messages, "tools": TOOLS, "temperature": 0, "stream": STREAM}
    request = urllib.request.Request(BASE + "/chat/completions", json.dumps(body).encode(), {
        "Content-Type": "application/json", "Authorization": "Bearer " + os.environ.get("OPENAI_API_KEY", "none")})
    with urllib.request.urlopen(request, timeout=300) as response:
        if not STREAM:
            return json.load(response)["choices"][0]["message"].get("tool_calls") or []
        calls = {}
        for line in response:
            if not line.startswith(b"data: ") or line.strip() == b"data: [DONE]":
                continue
            for choice in json.loads(line[6:])["choices"]:
                for part in choice["delta"].get("tool_calls") or []:
                    call = calls.setdefault(part["index"], {"id": "", "type": "function", "function": {"name": "", "arguments": ""}})
                    call["id"] += part.get("id") or ""
                    call["function"]["name"] += part["function"].get("name") or ""
                    call["function"]["arguments"] += part["function"].get("arguments") or ""
        return list(calls.values())


for _ in range(6):
    calls = ask(MESSAGES)
    if not calls:
        sys.exit("the model stopped without a decision")
    name = calls[0]["function"]["name"]
    if name != "read_probe":
        print("DECISION", name)
        break
    MESSAGES.append({"role": "assistant", "content": "", "tool_calls": calls[:1]})
    MESSAGES.append({"role": "tool", "tool_call_id": calls[0]["id"], "content": json.dumps({"temp_c": float(READING)})})
