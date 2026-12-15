'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const path = require('node:path');
const { TOOLS, handle } = require('../index.js');

const call = (name, args) => {
  const r = handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } });
  assert.strictEqual(r.result.isError, false, JSON.stringify(r));
  return r.result.structuredContent;
};

const survey = {
  title: 'Post-purchase experience',
  questions: [
    { id: 'q_nps', type: 'nps', prompt: 'How likely are you to recommend us?' },
    { id: 'q_csat', type: 'csat', prompt: 'How satisfied were you with delivery?' },
    { id: 'q_channel', type: 'choice', prompt: 'Where did you hear about us?', options: ['Search', 'Friend'] },
    { id: 'q_text', type: 'text', prompt: 'What could we do better?', required: false },
  ],
};
const responses = [
  { answers: { q_nps: 10, q_csat: 5, q_channel: 'Search' }, segment: 'E-commerce' },
  { answers: { q_nps: 9, q_csat: 4, q_channel: 'Friend' }, segment: 'E-commerce' },
  { answers: { q_nps: 3, q_csat: 2, q_channel: 'Search', q_text: 'Slow shipping' }, segment: 'Clinic', contact: 'a@example.com' },
  { answers: { q_nps: 7, q_csat: 4, q_channel: 'Friend' }, segment: 'Clinic' },
];

test('tools/list exposes six documented read-only tools', () => {
  const r = handle({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
  assert.strictEqual(r.result.tools.length, 6);
  assert.strictEqual(TOOLS.length, 6);
  for (const t of r.result.tools) {
    assert.ok(t.description.length > 40, t.name);
    assert.strictEqual(t.annotations.readOnlyHint, true);
  }
});

test('calculate_nps and calculate_csat from raw scores', () => {
  const nps = call('calculate_nps', { scores: [10, 9, 9, 7, 6, 3, 10, 8] });
  assert.strictEqual(nps.nps, 25); // 4 promoters, 2 detractors of 8
  assert.strictEqual(nps.promoters, 4);
  assert.strictEqual(nps.detractors, 2);
  assert.strictEqual(call('calculate_nps', { scores: [] }).nps, null);
  const csat = call('calculate_csat', { scores: [5, 4, 4, 2] });
  assert.strictEqual(csat.average, 3.75);
  assert.strictEqual(csat.satisfiedPct, 75);
  assert.strictEqual(csat.distribution[4], 2);
});

test('analyze_survey + segment_breakdown + detractor_alerts', () => {
  const a = call('analyze_survey', { survey, responses });
  assert.strictEqual(a.responses, 4);
  assert.strictEqual(a.nps.nps, 25); // 2 promoters, 1 detractor of 4
  assert.strictEqual(a.detractorsOpen, 1);
  assert.strictEqual(a.choices[0].options[0].count, 2);
  assert.ok(/pulseloop-demo/.test(a.note));
  const seg = call('segment_breakdown', { survey, responses });
  const clinic = seg.segments.find(s => s.segment === 'Clinic');
  assert.strictEqual(clinic.nps.nps, -50);
  const alerts = call('detractor_alerts', { survey, responses });
  assert.strictEqual(alerts.alertCount, 1);
  assert.strictEqual(alerts.alerts[0].priority, 'high');
  assert.strictEqual(alerts.alerts[0].contact, 'a@example.com');
});

test('validate_survey flags bad design and bad sample response', () => {
  const bad = call('validate_survey', { survey: { title: '', questions: [{ id: 'q1', type: 'choice', prompt: 'Pick', options: ['Only'] }] } });
  assert.strictEqual(bad.valid, false);
  assert.ok(bad.issues.some(i => /at least 2 options/.test(i)));
  assert.ok(bad.warnings.some(w => /headline score/.test(w)));
  const good = call('validate_survey', { survey, sampleAnswers: { q_nps: 11, q_csat: 5, q_channel: 'Search' } });
  assert.strictEqual(good.valid, true);
  assert.ok(good.sampleResponseErrors.some(e => /NPS must be 0-10/.test(e)));
});

test('stdio protocol smoke: initialize + tools/list', async () => {
  const proc = spawn(process.execPath, [path.join(__dirname, '..', 'index.js')], { stdio: ['pipe', 'pipe', 'pipe'] });
  const lines = [];
  proc.stdout.setEncoding('utf8');
  proc.stdout.on('data', d => lines.push(...d.split('\n').filter(Boolean)));
  proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } }) + '\n');
  proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
  proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }) + '\n');
  await new Promise(r => setTimeout(r, 800));
  proc.kill();
  const msgs = lines.map(l => JSON.parse(l));
  assert.strictEqual(msgs[0].result.serverInfo.name, 'pulseloop-mcp');
  assert.ok(/Analysis only/.test(msgs[0].result.instructions));
  assert.strictEqual(msgs[1].result.tools.length, 6);
});
