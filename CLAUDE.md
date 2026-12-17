@AGENTS.md

## Claude setup

- **Claude Code**: project `.mcp.json` defines the `store-cdp` server (`command: "node"`, `args: ["mcp/cdp-mcp-server.js"]`). Approve the `store-cdp` server when prompted.
- **Claude Desktop**: add an entry under `mcpServers` named `store-cdp` with `command: "node"` and `args: ["<ABSOLUTE_PATH_TO_PROJECT>/mcp/cdp-mcp-server.js"]`, then restart Claude Desktop. On Windows use forward slashes in the absolute path.
