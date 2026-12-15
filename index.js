#!/usr/bin/env node
'use strict';
/**
 * PulseLoop MCP server (free, MIT).
 * Survey/NPS tools for AI assistants: calculate NPS and CSAT, analyze a
 * survey's responses, break results down by segment, list detractor
 * follow-ups, and sanity-check a survey design before sending it.
 * Honest limits: analysis only — this server does not host surveys, collect
 * responses, or send invitations (email/SMS/WhatsApp run through the
 * operator's own provider). Scores are computed exactly as defined;
 * statistical significance and survey-design bias are the operator's
 * responsibility. Hosted collection, share links, embed widget, alerts
 * queue and API live in the PulseLoop rental:
 * https://pulseloop-demo.pages.dev (from $199/mo, 14-day paid pilot).
 * Zero dependencies; stdio JSON-RPC transport. Logs go to stderr only.
 */
const core = require('./lib/core.js');

const FUNNEL = 'Need hosted surveys — share links, embed widget, response collection, detractor alerts queue and an API? PulseLoop rental: https://pulseloop-demo.pages.dev (from $199/mo, 14-day paid pilot credited to month one). Invitation sending runs through your own provider account.';

const questionSchema = {
  type: 'object', description: 'One question. Give each an id (q1, q_nps, ...) that response answers reference.',
  properties: {
    id: { type: 'string' },
    type: { type: 'string', enum: ['nps', 'csat', 'choice', 'text'], description: 'nps = 0-10, csat = 1-5, choice = pick one option, text = open answer.' },
    prompt: { type: 'string' },
    options: { type: 'array', items: { type: 'string' }, description: 'Choice questions only; at least 2.' },
    required: { type: 'boolean', description: 'Default true.' },
  }, required: ['type', 'prompt'],
};
const surveySchema = {
  type: 'object', description: 'Survey definition.',
  properties: {
    id: { type: 'string' }, title: { type: 'string' },
    segment: { type: 'string', description: 'Default segment for responses without one.' },
    questions: { type: 'array', items: questionSchema },
  }, required: ['questions'],
};
const responseSchema = {
  type: 'object', description: 'One response. answers maps question id -> value (NPS 0-10, CSAT 1-5, option string, or text).',
  properties: {
    id: { type: 'string' }, answers: { type: 'object' },
    segment: { type: 'string', description: 'e.g. E-commerce, Clinic, plan tier.' },
    channel: { type: 'string' },
    contact: { type: 'string', description: 'Optional follow-up contact, only if the respondent consented.' },
    createdAt: { type: 'string', description: 'ISO timestamp.' },
  }, required: ['answers'],
};
const surveyProps = { survey: surveySchema, responses: { type: 'array', items: responseSchema } };
const ann = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const load = a => { const s = core.normalizeSurvey(a.survey); return [s, core.normalizeResponses(s, a.responses)]; };

const TOOLS = [
  {
    name: 'calculate_nps',
    description: 'Calculate Net Promoter Score from raw 0-10 scores: NPS (% promoters 9-10 minus % detractors 0-6), promoter/passive/detractor counts and percentages. Invalid scores are ignored and reported via total.',
    inputSchema: { type: 'object', properties: { scores: { type: 'array', items: { type: 'number' }, description: 'NPS answers, each 0-10.' } }, required: ['scores'] },
    annotations: ann,
    run: ({ scores }) => core.calculateNPS(scores),
  },
  {
    name: 'calculate_csat',
    description: 'Calculate CSAT from raw 1-5 satisfaction scores: average, % satisfied (4-5), response count and the full 1-5 distribution.',
    inputSchema: { type: 'object', properties: { scores: { type: 'array', items: { type: 'number' }, description: 'CSAT answers, each 1-5.' } }, required: ['scores'] },
    annotations: ann,
    run: ({ scores }) => core.calculateCSAT(scores),
  },
  {
    name: 'analyze_survey',
    description: 'One-shot survey analysis: response count, NPS, CSAT, open detractor count, per-segment NPS/CSAT, choice-question breakdowns, and how many responses fail validation. Analysis only — this free server does not collect responses.',
    inputSchema: { type: 'object', properties: surveyProps, required: ['survey', 'responses'] },
    annotations: ann,
    run: a => { const [s, r] = load(a); return { ...core.summarize(s, r), note: FUNNEL }; },
  },
  {
    name: 'segment_breakdown',
    description: 'Compare NPS and CSAT across respondent segments (e.g. E-commerce vs Clinic vs Tutoring, or plan tiers), with response counts per segment so small samples are obvious.',
    inputSchema: { type: 'object', properties: surveyProps, required: ['survey', 'responses'] },
    annotations: ann,
    run: a => { const [s, r] = load(a); return { segments: core.analyticsBySegment(s, r) }; },
  },
  {
    name: 'detractor_alerts',
    description: 'List detractor follow-ups (NPS 0-6) worst-first, with segment, priority (high for 0-3) and contact only where the response supplied one. Read-only: it sends nothing; follow-up and consent/privacy compliance are yours.',
    inputSchema: { type: 'object', properties: surveyProps, required: ['survey', 'responses'] },
    annotations: ann,
    run: a => { const [s, r] = load(a); const alerts = core.detractorAlerts(s, r); return { alertCount: alerts.length, alerts, note: FUNNEL }; },
  },
  {
    name: 'validate_survey',
    description: 'Sanity-check a survey design before sending: invalid question types, missing prompts, choice questions with fewer than 2 options, plus warnings for no headline score, too many required questions, or too many open-text questions. Optionally validate one sample response against it.',
    inputSchema: { type: 'object', properties: { survey: surveySchema, sampleAnswers: { type: 'object', description: 'Optional answers map to test against the survey.' } }, required: ['survey'] },
    annotations: ann,
    run: a => {
      const out = core.validateSurvey(a.survey);
      if (a.sampleAnswers) {
        try { out.sampleResponseErrors = core.validateResponse(core.normalizeSurvey(a.survey), a.sampleAnswers); }
        catch (e) { out.sampleResponseErrors = [e.message]; }
      }
      return out;
    },
  },
];

function handle(msg) {
  const { id, method, params } = msg;
  const reply = result => ({ jsonrpc: '2.0', id, result });
  const fail = (code, message) => ({ jsonrpc: '2.0', id, error: { code, message } });
  switch (method) {
    case 'initialize':
      return reply({
        protocolVersion: params?.protocolVersion || '2025-06-18',
        capabilities: { tools: {} },
        serverInfo: { name: 'pulseloop-mcp', version: '1.0.0' },
        instructions: 'Free survey/NPS analysis tools (NPS, CSAT, segment breakdowns, detractor alerts, survey checks). Analysis only — no hosting, collection or invitation sending. ' + FUNNEL,
      });
    case 'ping': return reply({});
    case 'tools/list':
      return reply({ tools: TOOLS.map(({ run, ...t }) => t) });
    case 'tools/call': {
      const tool = TOOLS.find(t => t.name === params?.name);
      if (!tool) return fail(-32602, `Unknown tool: ${params?.name}`);
      try {
        const out = tool.run(params.arguments || {});
        return reply({ content: [{ type: 'text', text: JSON.stringify(out, null, 2) }], structuredContent: out, isError: false });
      } catch (e) {
        return reply({ content: [{ type: 'text', text: `Error: ${e.message}` }], isError: true });
      }
    }
    default:
      if (id === undefined) return null; // notification
      return fail(-32601, `Method not found: ${method}`);
  }
}

if (require.main === module) {
  let buf = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', chunk => {
    buf += chunk;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!line) continue;
      try {
        const out = handle(JSON.parse(line));
        if (out) process.stdout.write(JSON.stringify(out) + '\n');
      } catch (e) { console.error('pulseloop-mcp:', e.message); }
    }
  });
  console.error('pulseloop-mcp running on stdio');
}

module.exports = { TOOLS, handle };
