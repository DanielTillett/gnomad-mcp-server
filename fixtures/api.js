import axios from 'axios';

axios.defaults.adapter = async config => {
  if (JSON.parse(config.data).variables.gene_symbol === 'INCOMPLETE') return { config, data: { data: { gene: { gene_id: 'example', symbol: 'INCOMPLETE' } } } };
  const { variables, query } = JSON.parse(config.data);
  if (variables.variantId) {
    if (/clinvar_variation_id|populations\s*\{[^}]*\baf\b/.test(query)) throw new Error('Unsupported field');
    const populations = [{ ac: 1, an: 4 }, { ac: 0, an: 0 }];
    return { data: { data: { variant: { variant_id: variables.variantId, exome: { populations } } } } };
  }
  if (variables.dataset && query.includes('variants(dataset:') && !query.includes('structural_variants')) {
    if (query.includes('transcript_consequences') || !query.includes('consequence: major_consequence')) {
      throw new Error('Invalid summary fields');
    }
    const variants = [{ variant_id: 'example', exome: { af: 0.001 }, transcript_consequence: { consequence: 'example' } }];
    return { data: { data: { gene: { variants }, region: { variants } } } };
  }
  if (variables.dataset) return { data: { data: { gene: { structural_variants: [] } } } };
  if (variables.gene_symbol === 'unscored') return { data: { data: {
    gene: { gnomad_constraint: { oe_lof_upper: null, pLI: null, mis_z: null } },
  } } };
  if (variables.gene_symbol === 'missing') return { data: { data: { gene: null } } };
  if (variables.gene_symbol === 'broken') return { data: {} };
  return { data: { data: { gene: { symbol: variables.gene_symbol, gene_id: 'example' } } } };

};
