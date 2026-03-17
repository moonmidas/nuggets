# Nuggets — FHRR Memory + Living Note Graph

This project uses `nuggets` for persistent memory.

The memory system now has three layers:
- FHRR-backed fact recall for fast `remember` / `recall` / `forget`
- A Zettelkasten-style graph in `~/.nuggets/graph/graph.json`
- A daily reflection pass that rewrites, merges, tags, and links notes

## When to use Nuggets

**Before searching for files or code patterns**, check memory first:
```bash
nuggets recall "what you're looking for"
```

**After discovering something useful**, cache it:
```bash
nuggets remember <nugget> "<key>" "<value>"
```

## What to remember

- File locations: `nuggets remember locations "auth handler" "src/auth/middleware.ts:47"`
- Commands: `nuggets remember project "test cmd" "pytest tests/ -v"`
- Patterns: `nuggets remember project "error handling" "uses Result type, never throws"`
- User preferences: `nuggets remember prefs "style" "2-space indent, no semicolons"`
- Bug fixes: `nuggets remember debug "CORS error" "add origin to allowlist in config.ts"`

## When note-level memory is better

Use the graph layer when the memory is more than a one-line fact:
- A durable note with a title and paragraph of context
- Something that should link to other notes
- Something likely to be rewritten or merged later
- Something the agent should revisit during daily cleanup

## What NOT to remember

- Anything longer than a short paragraph in the fact layer
- Temporary context that will not matter next session
- Information already in this file

## Commands

```bash
nuggets remember <nugget> <key> <value>   # Store or update a fact
nuggets recall <query>                     # Search all nuggets
nuggets recall <query> --nugget <name>     # Search one nugget
nuggets forget <nugget> <key>              # Remove a fact
nuggets list                               # Show all nuggets
nuggets facts <nugget>                     # Show facts in a nugget
```
