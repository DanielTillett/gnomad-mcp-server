# gnomAD MCP server

Retrieve population frequencies, variant summaries and gene constraint records.

Check the reference genome and dataset. Population frequency is the allele count divided by the allele number. A missing count or zero denominator gives `null`.

## Connect a client

Use Node.js 26 or later. Run these commands in the repository directory.

```sh
npm ci
npm test
```

Replace `/absolute/path/to` with the directory that contains your checkout. Add this entry to your client’s Model Context Protocol (MCP) configuration. The client starts the server over standard input and output.

```json
{
  "mcpServers": {
    "gnomad": {
      "command": "node",
      "args": [
        "/absolute/path/to/gnomad-mcp-server/build/index.js"
      ]
    }
  }
}
```

## Try a request

Select `gnomad_data` in your MCP client. Pass this JSON as the tool arguments.

```json
{
  "method": "get_variant",
  "variant_id": "11-5227002-T-A"
}
```

## Use with BioClaw

Set `GNOMAD_MCP_SERVER_PATH` in BioClaw’s `.env` to the absolute path of this checkout. Run `npm run test:genomics` from BioClaw to check the [whole suite](https://github.com/DanielTillett/bioclaw/blob/main/docs/servers.md). Prepare the other servers in the suite first.

## Operation reference

The server exposes 1 tool and 9 operations.

### `gnomad_data`

Pass one of these values in `method`. Use `tools/list` to check the input schema. Each row shows the other fields in one example request. A dash means the example used only `method`.

| Method | Example fields |
| --- | --- |
| `get_variant` | `variant_id` |
| `get_gene_variants` | `gene` |
| `get_gene_constraint` | `gene` |
| `get_population_frequencies` | `variant_id` |
| `search_variants_by_region` | `chrom`, `start`, `stop` |
| `get_structural_variants` | `gene` |
| `get_gene_info` | `gene` |
| `batch_gene_constraint` | `genes` |
| `filter_rare_variants` | `gene`, `max_af` |

## Reading the results

Each tool call reports malformed GraphQL responses as failures. Batch lookups can return a partial result. Check `errors` alongside `total_returned` and `total_requested`.

Variant co-occurrence is unavailable through this API. Use the [gnomAD browser](https://gnomad.broadinstitute.org/) for that information.
