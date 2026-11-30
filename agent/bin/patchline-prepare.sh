#!/bin/bash
# Pre-run script for the Hermes LLM job patchline-write. Its stdout is the model's context.
# Prints {"wakeAgent": false} when there is nothing to write, so the model is not called.
. "$HOME/patchline/agent/bin/_common.sh"
# Collect normally finishes in about a minute; if it is still running, skip this run's write rather than
# read half-written fact files. (No output on stdout but the JSON, because stdout is the model's context.)
pl_lock prepare 240 >/dev/null 2>&1 || { echo '{"wakeAgent": false}'; exit 0; }
python3 "$HOME/patchline/agent/prepare_write.py" --data "$HOME/patchline-data" --work "$HOME/.patchline-work"
