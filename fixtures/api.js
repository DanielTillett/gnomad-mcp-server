import axios from 'axios';

axios.defaults.adapter = async config => {
  const { variables } = JSON.parse(config.data);
  if (variables.dataset) return { data: { data: { gene: { structural_variants: [] } } } };
  if (variables.gene_symbol === 'unscored') return { data: { data: {
    gene: { gnomad_constraint: { oe_lof_upper: null, pLI: null, mis_z: null } },
  } } };
  if (variables.gene_symbol === 'missing') return { data: { data: { gene: null } } };
  if (variables.gene_symbol === 'broken') return { data: {} };
  return { data: { data: { gene: { symbol: variables.gene_symbol, gene_id: 'example' } } } };

};
