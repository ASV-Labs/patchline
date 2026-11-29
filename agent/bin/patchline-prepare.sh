#!/bin/bash
# Pre-run script for the Hermes LLM job patchline-write. Its stdout is the model's context.
# Prints {"wakeAgent": false} when there is nothing to write, so the model is not called.
exec python3 "$HOME/patchline/agent/prepare_write.py" --data "$HOME/patchline-data" --work "$HOME/.patchline-work"
