@AGENTS.md

## Claude setup

- **Claude Code**: project `.mcp.json` is already present. Approve the `playwright` server when prompted.
- **Claude Desktop**: add an entry under `mcpServers` with `command: "npx"` and `args: ["-y", "@playwright/mcp@latest", "--config", "<ABSOLUTE_PATH_TO_PROJECT>/mcp/playwright-mcp.json"]`, then restart Claude Desktop. On Windows use forward slashes in the absolute path.
