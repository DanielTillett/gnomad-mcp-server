# gnomAD MCP server

Each tool call reports malformed GraphQL responses as failures. Batch lookups can return a partial result. Check `errors` alongside `total_returned` and `total_requested`.

Variant co-occurrence is unavailable through this API. Use the [gnomAD browser](https://gnomad.broadinstitute.org/) for that information.

## Local checks

Use Node.js 26 or later. Run `npm ci` and `npm test` to build the server and run offline tests over MCP stdio. Run `npm start` to start the server.
