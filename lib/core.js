'use strict';
/* PulseLoop core logic, adapted from the PulseLoop product engine.
   Pure functions only: no network, no storage, no message sending. */
const QUESTION_TYPES = ['nps', 'csat', 'choice', 'text'];
function validateQuestion(q) {
  if (!q || !QUESTION_TYPES.includes(q.type)) return 'Invalid question type (use nps, csat, choice or text)';
  if (!String(q.prompt || '').trim()) return 'Question prompt is required';
  if (q.type === 'choice' && (!Array.isArray(q.options) || q.options.filter(o => String(o).trim()).length < 2))
    return 'Choice questions need at least 2 options';
  return null;
}
/** Normalize a plain survey definition; throws with a clear message if invalid. */
function normalizeSurvey(input = {}) {
  const questions = (input.questions || []).map((q, i) => ({
    id: q.id || 'q' + (i + 1), type: q.type, prompt: String(q.prompt || '').trim(),
    options: q.type === 'choice' ? (q.options || []).map(o => String(o).trim()).filter(Boolean) : undefined,
    required: q.required !== false,
  }));
  if (!questions.length) throw new Error('At least one question is required');
  for (const q of questions) { const e = validateQuestion(q); if (e) throw new Error(e + ' (question ' + q.id + ')'); }
  return {
    id: input.id || 'survey', title: String(input.title || 'Untitled survey').trim(),
    segment: String(input.segment || 'General').trim() || 'General', questions,
  };
}
function validateSurvey(input = {}) {
  const issues = [], warnings = [];
  if (!String(input.title || '').trim()) warnings.push('Survey has no title');
  const qs = input.questions || [];
  if (!qs.length) issues.push('At least one question is required');
  qs.forEach((q, i) => { const e = validateQuestion(q); if (e) issues.push('Question ' + (i + 1) + ': ' + e); });
  const types = qs.map(q => q.type);
  if (qs.length && !types.includes('nps') && !types.includes('csat'))
    warnings.push('No NPS or CSAT question — you will get no headline score');
  if (qs.filter(q => q.required !== false).length > 5)
    warnings.push('More than 5 required questions usually hurts completion rates');
  if (types.filter(t => t === 'text').length > 2)
    warnings.push('More than 2 open-text questions usually hurts completion rates');
  return { valid: issues.length === 0, issues, warnings, questionCount: qs.length };
}
function validateResponse(survey, answers) {
  const errors = [];
  for (const q of survey.questions) {
    const a = answers ? answers[q.id] : undefined;
    if (a === undefined || a === null || a === '') { if (q.required) errors.push(q.prompt + ': answer required'); continue; }
    if (q.type === 'nps' && (!Number.isInteger(a) || a < 0 || a > 10)) errors.push(q.prompt + ': NPS must be 0-10');
    if (q.type === 'csat' && (!Number.isInteger(a) || a < 1 || a > 5)) errors.push(q.prompt + ': CSAT must be 1-5');
    if (q.type === 'choice' && !q.options.includes(a)) errors.push(q.prompt + ': invalid option');
    if (q.type === 'text' && String(a).length > 2000) errors.push(q.prompt + ': text too long (max 2000)');
  }
  return errors;
}
const normalizeResponses = (survey, responses) => (responses || []).map((r, i) => ({
  id: r.id || 'resp_' + (i + 1), answers: r.answers || {},
  segment: String(r.segment || survey.segment || 'General'),
  channel: String(r.channel || 'link'), contact: String(r.contact || '').slice(0, 200),
  createdAt: r.createdAt || null,
}));
const npsCategory = score => score >= 9 ? 'promoter' : score >= 7 ? 'passive' : 'detractor';
function npsScores(survey, responses) {
  const ids = survey.questions.filter(q => q.type === 'nps').map(q => q.id);
  const scores = [];
  for (const r of responses) for (const id of ids)
    if (Number.isInteger(r.answers[id]) && r.answers[id] >= 0 && r.answers[id] <= 10) scores.push(r.answers[id]);
  return scores;
}
/** NPS = % promoters (9-10) minus % detractors (0-6), rounded. */
function calculateNPS(scores) {
  const clean = (scores || []).filter(s => Number.isInteger(s) && s >= 0 && s <= 10);
  if (!clean.length) return { nps: null, promoters: 0, passives: 0, detractors: 0, total: 0 };
  let p = 0, pa = 0, d = 0;
  for (const s of clean) { const c = npsCategory(s); if (c === 'promoter') p++; else if (c === 'passive') pa++; else d++; }
  const pct = n => Math.round(n / clean.length * 1000) / 10;
  return { nps: Math.round((p - d) / clean.length * 100), promoters: p, passives: pa, detractors: d, total: clean.length,
    promoterPct: pct(p), passivePct: pct(pa), detractorPct: pct(d) };
}
function csatValues(survey, responses) {
  const ids = survey.questions.filter(q => q.type === 'csat').map(q => q.id);
  const vals = [];
  for (const r of responses) for (const id of ids)
    if (Number.isInteger(r.answers[id]) && r.answers[id] >= 1 && r.answers[id] <= 5) vals.push(r.answers[id]);
  return vals;
}
/** CSAT from 1-5 scores: average plus % satisfied (4-5). */
function calculateCSAT(values) {
  const clean = (values || []).filter(v => Number.isInteger(v) && v >= 1 && v <= 5);
  if (!clean.length) return { average: null, satisfiedPct: null, total: 0 };
  const distribution = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  clean.forEach(v => distribution[v]++);
  return {
    average: Math.round(clean.reduce((a, b) => a + b, 0) / clean.length * 100) / 100,
    satisfiedPct: Math.round(clean.filter(v => v >= 4).length / clean.length * 100),
    total: clean.length, distribution,
  };
}
/** Open detractor follow-ups (NPS 0-6), worst first. Contact details pass through only if supplied. */
function detractorAlerts(survey, responses) {
  const alerts = [];
  for (const r of responses) for (const q of survey.questions.filter(q => q.type === 'nps')) {
    const s = r.answers[q.id];
    if (Number.isInteger(s) && s <= 6) alerts.push({
      responseId: r.id, question: q.prompt, score: s, segment: r.segment,
      contact: r.contact || '', createdAt: r.createdAt, status: 'open',
      priority: s <= 3 ? 'high' : 'normal',
    });
  }
  return alerts.sort((a, b) => a.score - b.score || String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
}
function analyticsBySegment(survey, responses) {
  const groups = {};
  for (const r of responses) (groups[r.segment || 'General'] = groups[r.segment || 'General'] || []).push(r);
  return Object.keys(groups).sort().map(segment => {
    const rs = groups[segment];
    return { segment, responses: rs.length, nps: calculateNPS(npsScores(survey, rs)), csat: calculateCSAT(csatValues(survey, rs)) };
  });
}
function choiceBreakdown(survey, responses) {
  return survey.questions.filter(q => q.type === 'choice').map(q => ({
    questionId: q.id, prompt: q.prompt,
    options: q.options.map(opt => {
      const count = responses.filter(r => r.answers[q.id] === opt).length;
      return { option: opt, count, pct: responses.length ? Math.round(count / responses.length * 100) : 0 };
    }),
  }));
}
function textAnswers(survey, responses) {
  return survey.questions.filter(q => q.type === 'text').map(q => ({
    questionId: q.id, prompt: q.prompt,
    answers: responses.map(r => r.answers[q.id]).filter(a => typeof a === 'string' && a.trim()),
  }));
}
function summarize(survey, responses) {
  return {
    surveyId: survey.id, title: survey.title, responses: responses.length,
    nps: calculateNPS(npsScores(survey, responses)),
    csat: calculateCSAT(csatValues(survey, responses)),
    detractorsOpen: detractorAlerts(survey, responses).length,
    bySegment: analyticsBySegment(survey, responses),
    choices: choiceBreakdown(survey, responses),
    invalidResponses: responses.filter(r => validateResponse(survey, r.answers).length).length,
  };
}
module.exports = { QUESTION_TYPES, validateQuestion, validateSurvey, normalizeSurvey, validateResponse, normalizeResponses, npsCategory, npsScores, calculateNPS, csatValues, calculateCSAT, detractorAlerts, analyticsBySegment, choiceBreakdown, textAnswers, summarize };
