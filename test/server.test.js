import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const client = new Client({ name: 'test', version: '1' });
before(async () => {
  await client.connect(new StdioClientTransport({
    command: process.execPath,
    args: ['--import', './fixtures/api.js', 'build/index.js'],
  }));
  const { tools } = await client.listTools();
  assert.ok(tools.some(tool => tool.name === 'gnomad_data'));
});
after(() => client.close());

async function call(method, args) {
  const result = await client.callTool({ name: 'gnomad_data', arguments: { method, ...args } });
  const text = result.content[0].text;
  if (result.isError) throw new Error(text);
  return JSON.parse(text);
}

test('distinguishes partial batches from a complete failure', async () => {
  const batch = await call('batch_gene_constraint', { genes: ['example', 'missing'] });
  assert.equal(batch.total_returned, 1);
  assert.equal(batch.errors.length, 1);
  await assert.rejects(call('batch_gene_constraint', { genes: ['missing'] }), /not found/);
  await assert.rejects(call('get_gene_info', { gene: 'broken' }), /Invalid gnomAD/);
});

test('rejects invalid batch and interval arguments', async () => {
  await assert.rejects(call('batch_gene_constraint', { genes: 'bad' }), /genes/);
  await assert.rejects(call('search_variants_by_region', { chrom: '1', start: 9, stop: 2 }), /start/);
});

test('leaves interpretations empty when scores are unavailable', async () => {
  const { interpretation } = await call('get_gene_constraint', { gene: 'unscored' });
  assert.equal(interpretation.loeuf_interpretation, null);
  assert.equal(interpretation.pLI_interpretation, null);
  assert.equal(interpretation.missense_interpretation, null);
});

test('selects the structural dataset for the requested reference', async () => {
  const current = await call('get_structural_variants', { gene: 'example' });
  const previous = await call('get_structural_variants', { gene: 'example', reference_genome: 'GRCh37' });
  assert.equal(current.dataset, 'gnomad_sv_r4');
  assert.equal(previous.dataset, 'gnomad_sv_r2_1');
});

test('uses supported variant fields and preserves summary arrays', async () => {
  const variant_id = '1-10-A-G';
  assert.equal((await call('get_variant', { variant_id })).variant_id, variant_id);
  const { exome } = await call('get_population_frequencies', { variant_id });
  assert.deepEqual(exome.populations.map(row => row.af), [0.25, null]);
  for (const [method, args] of [
    ['get_gene_variants', { gene: 'example' }],
    ['filter_rare_variants', { gene: 'example', max_af: 0.01 }],
    ['search_variants_by_region', { chrom: '1', start: 1, stop: 100 }],
  ]) {
    const result = await call(method, args);
    assert.equal(result.variants[0].transcript_consequences[0].consequence, 'example');
  }
});

test('rejects an invalid provider record', async () => {
  await assert.rejects(call('get_gene_variants', { gene: 'INCOMPLETE' }), /Missing gnomAD variants/i);
});
