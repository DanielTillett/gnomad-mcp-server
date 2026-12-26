#!/usr/bin/env node
/**
 * gnomAD (Genome Aggregation Database) MCP Server
 * Single-tool server providing access to gnomAD variant frequency,
 * gene constraint, and population genetics data via GraphQL API.
 */
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema, } from '@modelcontextprotocol/sdk/types.js';
import axios from 'axios';
// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
function txt(data) {
    return {
        content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
    };
}
function err(msg) {
    return {
        content: [{ type: 'text', text: JSON.stringify({ error: msg }) }],
        isError: true,
    };
}
// ---------------------------------------------------------------------------
// API client
// ---------------------------------------------------------------------------
const GNOMAD_API = 'https://gnomad.broadinstitute.org/api';
async function gql(query, variables) {
    const res = await axios.post(GNOMAD_API, { query, variables }, {
        timeout: 60000,
        headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            'User-Agent': 'gnomAD-MCP-Server/1.0.0',
        },
    });
    if (res.data.errors && res.data.errors.length > 0) {
        throw new Error(res.data.errors.map((e) => e.message).join('; '));
    }
    if (!res.data?.data || typeof res.data.data !== 'object')
        throw new Error('Invalid gnomAD response');
    return res.data.data;
}
// ---------------------------------------------------------------------------
// Method handlers
// ---------------------------------------------------------------------------
async function getVariant(args) {
    const variantId = args.variant_id;
    if (!variantId)
        return err('variant_id is required (e.g., "17-43094692-G-A")');
    const dataset = args.dataset || 'gnomad_r4';
    const query = `
    query($variantId: String!, $dataset: DatasetId!) {
      variant(variantId: $variantId, dataset: $dataset) {
        variant_id
        chrom
        pos
        ref
        alt
        rsids
        caid
        exome {
          ac
          an
          af
        }
        genome {
          ac
          an
          af
        }
        transcript_consequences {
          gene_symbol
          gene_id
          transcript_id
          consequence: major_consequence
          lof
          lof_filter
          lof_flags
          hgvsc
          hgvsp
          is_canonical
        }
        in_silico_predictors {
          id
          value
          flags
        }
      }
    }
  `;
    const data = await gql(query, { variantId, dataset });
    if (!data.variant)
        return err(`Variant ${variantId} not found in dataset ${dataset}`);
    return txt(data.variant);
}
// Summary queries return a single consequence. Keep the array contract used by clients.
function withConsequences({ transcript_consequence, ...variant }) {
    return { ...variant, transcript_consequences: transcript_consequence ? [transcript_consequence] : [] };
}
async function getGeneVariants(args) {
    const gene = args.gene;
    if (!gene)
        return err('gene is required');
    const dataset = args.dataset || 'gnomad_r4';
    const referenceGenome = args.reference_genome || 'GRCh38';
    const query = `
    query($gene_symbol: String!, $reference_genome: ReferenceGenomeId!, $dataset: DatasetId!) {
      gene(gene_symbol: $gene_symbol, reference_genome: $reference_genome) {
        gene_id
        symbol
        variants(dataset: $dataset) {
          variant_id
          pos
          ref
          alt
          exome {
            ac
            an
            af
          }
          genome {
            ac
            an
            af
          }
          transcript_consequence {
            consequence: major_consequence
            lof
            lof_flags
            is_canonical
          }
        }
      }
    }
  `;
    const data = await gql(query, { gene_symbol: gene, reference_genome: referenceGenome, dataset });
    if (!data.gene)
        return err(`Gene ${gene} not found`);
    if (!Array.isArray(data.gene.variants))
        return err('Missing gnomAD variants');
    const variants = data.gene.variants;
    const totalCount = variants.length;
    const truncated = totalCount > 500;
    const limited = truncated ? variants.slice(0, 500) : variants;
    return txt({
        gene_id: data.gene.gene_id,
        symbol: data.gene.symbol,
        dataset,
        total_variants: totalCount,
        showing: limited.length,
        truncated,
        variants: limited.map(withConsequences),
    });
}
async function getGeneConstraint(args) {
    const gene = args.gene;
    if (!gene)
        return err('gene is required');
    const referenceGenome = args.reference_genome || 'GRCh38';
    const query = `
    query($gene_symbol: String!, $reference_genome: ReferenceGenomeId!) {
      gene(gene_symbol: $gene_symbol, reference_genome: $reference_genome) {
        gene_id
        symbol
        gnomad_constraint {
          pLI
          oe_lof
          oe_lof_lower
          oe_lof_upper
          oe_mis
          oe_mis_lower
          oe_mis_upper
          mis_z
          syn_z
          exp_lof
          obs_lof
          exp_mis
          obs_mis
          exp_syn
          obs_syn
        }
      }
    }
  `;
    const data = await gql(query, { gene_symbol: gene, reference_genome: referenceGenome });
    if (!data.gene)
        return err(`Gene ${gene} not found`);
    const constraint = data.gene.gnomad_constraint;
    return txt({
        gene_id: data.gene.gene_id,
        symbol: data.gene.symbol,
        constraint,
        interpretation: constraint
            ? {
                loeuf: constraint.oe_lof_upper,
                loeuf_interpretation: !Number.isFinite(constraint.oe_lof_upper) ? null : constraint.oe_lof_upper < 0.35
                    ? 'Loss-of-function intolerant (haploinsufficient)'
                    : constraint.oe_lof_upper < 0.6
                        ? 'Moderately constrained against LoF'
                        : 'Tolerant of loss-of-function variation',
                pLI_interpretation: !Number.isFinite(constraint.pLI) ? null : constraint.pLI > 0.9
                    ? 'Extremely LoF intolerant (pLI > 0.9)'
                    : constraint.pLI > 0.5
                        ? 'Likely LoF intolerant'
                        : 'LoF tolerant',
                missense_interpretation: !Number.isFinite(constraint.mis_z) ? null : constraint.mis_z > 3.09
                    ? 'Significantly constrained against missense'
                    : 'Not significantly constrained against missense',
            }
            : null,
    });
}
async function getPopulationFrequencies(args) {
    const variantId = args.variant_id;
    if (!variantId)
        return err('variant_id is required (e.g., "17-43094692-G-A")');
    const dataset = args.dataset || 'gnomad_r4';
    const query = `
    query($variantId: String!, $dataset: DatasetId!) {
      variant(variantId: $variantId, dataset: $dataset) {
        variant_id
        exome {
          ac
          an
          af
          populations {
            id
            ac
            an
          }
        }
        genome {
          ac
          an
          af
          populations {
            id
            ac
            an
          }
        }
      }
    }
  `;
    const data = await gql(query, { variantId, dataset });
    if (!data.variant)
        return err(`Variant ${variantId} not found in dataset ${dataset}`);
    for (const cohort of [data.variant.exome, data.variant.genome]) {
        for (const population of cohort?.populations ?? []) {
            const { ac, an } = population;
            population.af = Number.isFinite(ac) && an > 0 ? ac / an : null;
        }
    }
    return txt(data.variant);
}
async function searchVariantsByRegion(args) {
    const chrom = args.chrom;
    const start = args.start;
    const stop = args.stop;
    if (start !== undefined && stop !== undefined && start > stop)
        return err('start must not exceed stop');
    if (!chrom || start === undefined || stop === undefined)
        return err('chrom, start, and stop are required');
    const dataset = args.dataset || 'gnomad_r4';
    const referenceGenome = args.reference_genome || 'GRCh38';
    const query = `
    query($chrom: String!, $start: Int!, $stop: Int!, $reference_genome: ReferenceGenomeId!, $dataset: DatasetId!) {
      region(chrom: $chrom, start: $start, stop: $stop, reference_genome: $reference_genome) {
        variants(dataset: $dataset) {
          variant_id
          pos
          ref
          alt
          exome {
            ac
            an
            af
          }
          genome {
            ac
            an
            af
          }
          transcript_consequence {
            consequence: major_consequence
            gene_symbol
            lof
            is_canonical
          }
        }
      }
    }
  `;
    const data = await gql(query, { chrom, start, stop, reference_genome: referenceGenome, dataset });
    if (!data.region)
        return err(`Region ${chrom}:${start}-${stop} not found`);
    if (!Array.isArray(data.region.variants))
        return err('Missing gnomAD variants');
    const variants = data.region.variants;
    const totalCount = variants.length;
    const truncated = totalCount > 500;
    const limited = truncated ? variants.slice(0, 500) : variants;
    return txt({
        region: `${chrom}:${start}-${stop}`,
        reference_genome: referenceGenome,
        dataset,
        total_variants: totalCount,
        showing: limited.length,
        truncated,
        variants: limited.map(withConsequences),
    });
}
async function getStructuralVariants(args) {
    const gene = args.gene;
    if (!gene)
        return err('gene is required');
    const referenceGenome = args.reference_genome || 'GRCh38';
    const dataset = referenceGenome === 'GRCh37' ? 'gnomad_sv_r2_1' : 'gnomad_sv_r4';
    const query = `
    query($gene_symbol: String!, $reference_genome: ReferenceGenomeId!, $dataset: StructuralVariantDatasetId!) {
      gene(gene_symbol: $gene_symbol, reference_genome: $reference_genome) {
        gene_id
        symbol
        structural_variants(dataset: $dataset) {
          variant_id
          type
          chrom
          pos
          end
          af
          ac
          an
        }
      }
    }
  `;
    const data = await gql(query, { gene_symbol: gene, reference_genome: referenceGenome, dataset });
    if (!data.gene)
        return err(`Gene ${gene} not found`);
    const svs = data.gene.structural_variants;
    if (!Array.isArray(svs))
        return err('Invalid gnomAD structural variant response');
    return txt({
        gene_id: data.gene.gene_id,
        symbol: data.gene.symbol,
        dataset,
        total_structural_variants: svs.length,
        structural_variants: svs,
    });
}
async function getGeneInfo(args) {
    const gene = args.gene;
    if (!gene)
        return err('gene is required');
    const referenceGenome = args.reference_genome || 'GRCh38';
    const query = `
    query($gene_symbol: String!, $reference_genome: ReferenceGenomeId!) {
      gene(gene_symbol: $gene_symbol, reference_genome: $reference_genome) {
        gene_id
        symbol
        chrom
        start
        stop
        strand
        canonical_transcript_id
        mane_select_transcript {
          ensembl_id
          refseq_id
        }
      }
    }
  `;
    const data = await gql(query, { gene_symbol: gene, reference_genome: referenceGenome });
    if (!data.gene)
        return err(`Gene ${gene} not found`);
    return txt(data.gene);
}
async function batchGeneConstraint(args) {
    const genes = args.genes;
    if (!genes || genes.length === 0)
        return err('genes array is required');
    if (genes.length > 20)
        return err('Maximum 20 genes per request');
    const referenceGenome = args.reference_genome || 'GRCh38';
    const results = [];
    const errors = [];
    for (const gene of genes) {
        try {
            const query = `
        query($gene_symbol: String!, $reference_genome: ReferenceGenomeId!) {
          gene(gene_symbol: $gene_symbol, reference_genome: $reference_genome) {
            gene_id
            symbol
            gnomad_constraint {
              pLI
              oe_lof
              oe_lof_lower
              oe_lof_upper
              oe_mis
              oe_mis_lower
              oe_mis_upper
              mis_z
              syn_z
              exp_lof
              obs_lof
              exp_mis
              obs_mis
              exp_syn
              obs_syn
            }
          }
        }
      `;
            const data = await gql(query, { gene_symbol: gene, reference_genome: referenceGenome });
            if (data.gene) {
                results.push({
                    symbol: data.gene.symbol,
                    gene_id: data.gene.gene_id,
                    constraint: data.gene.gnomad_constraint,
                });
            }
            else {
                errors.push(`${gene}: not found`);
            }
        }
        catch (e) {
            errors.push(`${gene}: ${e instanceof Error ? e.message : String(e)}`);
        }
    }
    if (!results.length)
        return err(errors.join('; '));
    return txt({
        total_requested: genes.length,
        total_returned: results.length,
        results,
        errors: errors.length > 0 ? errors : undefined,
    });
}
async function filterRareVariants(args) {
    const gene = args.gene;
    if (!gene)
        return err('gene is required');
    const maxAf = args.max_af ?? 0.001;
    const dataset = args.dataset || 'gnomad_r4';
    const referenceGenome = args.reference_genome || 'GRCh38';
    const query = `
    query($gene_symbol: String!, $reference_genome: ReferenceGenomeId!, $dataset: DatasetId!) {
      gene(gene_symbol: $gene_symbol, reference_genome: $reference_genome) {
        gene_id
        symbol
        variants(dataset: $dataset) {
          variant_id
          pos
          ref
          alt
          exome {
            ac
            an
            af
          }
          genome {
            ac
            an
            af
          }
          transcript_consequence {
            consequence: major_consequence
            lof
            lof_flags
            is_canonical
          }
        }
      }
    }
  `;
    const data = await gql(query, { gene_symbol: gene, reference_genome: referenceGenome, dataset });
    if (!data.gene)
        return err(`Gene ${gene} not found`);
    if (!Array.isArray(data.gene.variants))
        return err('Missing gnomAD variants');
    const allVariants = data.gene.variants;
    // Filter by max AF: check both exome and genome AF
    const filtered = allVariants.filter((v) => {
        const exomeAf = v.exome?.af ?? 0;
        const genomeAf = v.genome?.af ?? 0;
        const combinedAf = Math.max(exomeAf, genomeAf);
        return combinedAf <= maxAf && combinedAf > 0;
    });
    const totalCount = filtered.length;
    const truncated = totalCount > 500;
    const limited = truncated ? filtered.slice(0, 500) : filtered;
    return txt({
        gene_id: data.gene.gene_id,
        symbol: data.gene.symbol,
        dataset,
        max_af_filter: maxAf,
        total_variants_in_gene: allVariants.length,
        rare_variants_found: totalCount,
        showing: limited.length,
        truncated,
        variants: limited.map(withConsequences),
    });
}
// ---------------------------------------------------------------------------
// Server setup
// ---------------------------------------------------------------------------
const METHODS = [
    'get_variant',
    'get_gene_variants',
    'get_gene_constraint',
    'get_population_frequencies',
    'search_variants_by_region',
    'get_structural_variants',
    'get_gene_info',
    'batch_gene_constraint',
    'filter_rare_variants',
];
const server = new Server({ name: 'gnomad-server', version: '1.0.0' }, { capabilities: { tools: {} } });
const catalog = {
    tools: [
        {
            name: 'gnomad_data',
            description: 'Query the gnomAD (Genome Aggregation Database) for variant allele frequencies, gene constraint scores, population-specific frequencies, structural variants, and region-based variant searches. Choose a method and supply its parameters.',
            inputSchema: {
                type: 'object',
                properties: {
                    method: {
                        type: 'string',
                        enum: METHODS,
                        description: [
                            'get_variant - Get variant details by ID (e.g., "17-43094692-G-A"): frequencies, consequences, LoF',
                            'get_gene_variants - Get all variants in a gene with frequencies and consequences',
                            'get_gene_constraint - Get constraint scores (pLI, LOEUF, o/e ratios, z-scores)',
                            'get_population_frequencies - Get per-population allele frequencies for a variant',
                            'search_variants_by_region - Search variants in a genomic region (chrom:start-stop)',
                            'get_structural_variants - Get structural variants overlapping a gene',
                            'get_gene_info - Get basic gene info (coordinates, strand, transcripts)',
                            'batch_gene_constraint - Get constraint scores for multiple genes (max 20)',
                            'filter_rare_variants - Get variants in a gene filtered by max allele frequency',
                        ].join('\n'),
                    },
                    variant_id: {
                        type: 'string', pattern: '\\S',
                        description: 'Variant ID in chrom-pos-ref-alt format (e.g., "17-43094692-G-A"). For get_variant, get_population_frequencies.',
                    },
                    gene: {
                        type: 'string', pattern: '\\S',
                        description: 'Gene symbol (e.g., BRCA1, TP53). For get_gene_variants, get_gene_constraint, get_structural_variants, get_gene_info, filter_rare_variants.',
                    },
                    genes: {
                        type: 'array',
                        items: { type: 'string', pattern: '\\S' },
                        minItems: 1, maxItems: 20,
                        description: 'Array of gene symbols for batch_gene_constraint (max 20).',
                    },
                    chrom: {
                        type: 'string', pattern: '\\S',
                        description: 'Chromosome (e.g., "17"). For search_variants_by_region.',
                    },
                    start: {
                        type: 'integer', minimum: 1,
                        description: 'Region start position. For search_variants_by_region.',
                    },
                    stop: {
                        type: 'integer', minimum: 1,
                        description: 'Region stop position. For search_variants_by_region.',
                    },
                    dataset: {
                        type: 'string', pattern: '\\S',
                        description: 'gnomAD dataset: gnomad_r4 (default), gnomad_r3, gnomad_r2_1.',
                    },
                    reference_genome: {
                        type: 'string', pattern: '\\S',
                        description: 'Reference genome: GRCh38 (default) or GRCh37.',
                    },
                    max_af: {
                        type: 'number', minimum: 0, maximum: 1,
                        description: 'Max allele frequency filter for filter_rare_variants (default: 0.001).',
                    },
                },
                required: ['method'],
                additionalProperties: false,
            },
        },
    ],
};
const validate = new AjvJsonSchemaValidator().getValidator(catalog.tools[0].inputSchema);
server.setRequestHandler(ListToolsRequestSchema, async () => catalog);
server.setRequestHandler(CallToolRequestSchema, async (request) => {
    if (request.params.name !== 'gnomad_data') {
        return err(`Unknown tool: ${request.params.name}`);
    }
    const args = (request.params.arguments ?? {});
    const check = validate(args);
    if (!check.valid)
        return err(check.errorMessage);
    const method = args.method;
    try {
        switch (method) {
            case 'get_variant':
                return await getVariant(args);
            case 'get_gene_variants':
                return await getGeneVariants(args);
            case 'get_gene_constraint':
                return await getGeneConstraint(args);
            case 'get_population_frequencies':
                return await getPopulationFrequencies(args);
            case 'search_variants_by_region':
                return await searchVariantsByRegion(args);
            case 'get_structural_variants':
                return await getStructuralVariants(args);
            case 'get_gene_info':
                return await getGeneInfo(args);
            case 'batch_gene_constraint':
                return await batchGeneConstraint(args);
            case 'filter_rare_variants':
                return await filterRareVariants(args);
            default:
                return err(`Unknown method: ${method}. Valid: ${METHODS.join(', ')}`);
        }
    }
    catch (e) {
        const axErr = e;
        if (axErr.response) {
            return err(`gnomAD API ${axErr.response.status}: ${axErr.response.statusText}`);
        }
        return err(e instanceof Error ? e.message : String(e));
    }
});
async function main() {
    const transport = new StdioServerTransport();
    await server.connect(transport);
    console.error('gnomAD MCP Server running on stdio');
}
main().catch((e) => {
    console.error('Server error:', e);
    process.exit(1);
});
