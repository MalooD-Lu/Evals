// Metric catalog - fixed for v1

export const AI_METRICS = [
  { key: 'call_outcome', label: 'Call outcome', type: 'boolean' },
  { key: 'task_completion', label: 'Task completion', type: 'boolean' },
  { key: 'sentiment_trajectory', label: 'Sentiment trajectory', type: 'boolean' },
  { key: 'relevance', label: 'Relevance', type: 'boolean' },
  { key: 'intent_handled', label: 'Intent handled', type: 'boolean' },
  { key: 'escalation_binary', label: 'Escalation binary', type: 'boolean' },
  { key: 'escalation_effectiveness', label: 'Escalation effectiveness', type: 'scale5' },
  { key: 'agent_verdict', label: 'Agent verdict', type: 'boolean' },
  { key: 'hallucination', label: 'Hallucination', type: 'boolean' },
  { key: 'instruction_adherence', label: 'Instruction adherence', type: 'boolean' },
  { key: 'recovery_success', label: 'Recovery success', type: 'boolean' },
  { key: 'caller_sentiment_open', label: 'Caller sentiment at open', type: 'boolean' },
  { key: 'caller_sentiment_close', label: 'Caller sentiment at close', type: 'boolean' },
];

export const HUMAN_METRICS = [
  { key: 'flow_and_tone', label: 'Flow & tone', type: 'scale5' },
  { key: 'entity_recognition', label: 'Entity recognition', type: 'passfail' },
  { key: 'naturalness', label: 'Naturalness', type: 'scale5' },
  { key: 'prosody', label: 'Prosody', type: 'scale5' },
  { key: 'pronunciation', label: 'Pronunciation', type: 'passfail' },
  { key: 'coherence', label: 'Coherence', type: 'scale5' },
];

export const INDUSTRY_METRICS = [
  { key: 'regulation_adherence', label: 'Regulation adherence', type: 'passfail' },
  { key: 'mirrors_standard_caller', label: 'Mirrors standard caller', type: 'scale5' },
  { key: 'outcome_delivery', label: 'Outcome delivery', type: 'scale5' },
];

export const FAILURE_TYPES = {
  ASR_error: ['Proper_noun','Number','Accent','Background_noise','Crosstalk','Low_SNR','Truncation'],
  Wrong_intent: ['Ambiguous_utterance','Mid-call_topic_switch','Compound_intent','Out_of_domain'],
  Policy_gap: ['Missing_scenario','Edge_case','Language_switch','Vertical_specific_gap'],
  Policy_violation: ['Ignored_rule','Wrong_priority','Contradicted_earlier_turn'],
  Hallucination: ['Invented_fact','Misquoted_tool_output','False_eligibility','Fabricated_entity'],
  Tool_failure: ['Timeout','Wrong_lookup','No_result_handled_badly','Auth_error'],
  Caller_triggered: ['Adversarial','Mumbled','Non-native_speaker','Switched_language','Gave_contradictory_info'],
};

export const RECOVERY_TYPES = ['Re-asked','Rephrased','Escalated','Summarized_and_confirmed','Ignored','Hallucinated_past_it'];
export const RECOVERY_OUTCOMES = ['Recovered_fully','Recovered_partially','Failed_to_recover','Not_attempted'];
export const SENTIMENT_SHIFTS = ['Positive','Neutral','Negative','Already_negative'];
export const POLICY_GAP_OPTS = ['Gap','Violation','N/A'];
export const CONFIDENCE = ['High','Medium','Low'];

export function buildLabelingPrompt(agentPrompt, transcript) {
  return `Agent system prompt:\n"""\n${agentPrompt}\n"""\n\nCall transcript:\n"""\n${transcript}\n"""\n\nAssess EACH of the 13 metrics. Return ONLY a JSON object (no preamble, no code fences) with this exact shape:\n{\n  "call_outcome": { "value": true, "rationale": "..." },\n  "task_completion": { "value": true, "rationale": "..." },\n  "sentiment_trajectory": { "value": true, "rationale": "..." },\n  "relevance": { "value": true, "rationale": "..." },\n  "intent_handled": { "value": true, "rationale": "..." },\n  "escalation_binary": { "value": false, "rationale": "..." },\n  "escalation_effectiveness": { "value": 3, "rationale": "..." },\n  "agent_verdict": { "value": true, "rationale": "..." },\n  "hallucination": { "value": false, "rationale": "..." },\n  "instruction_adherence": { "value": true, "rationale": "..." },\n  "recovery_success": { "value": true, "rationale": "..." },\n  "caller_sentiment_open": { "value": true, "rationale": "..." },\n  "caller_sentiment_close": { "value": true, "rationale": "..." }\n}\n\nValues for booleans: true for pass/positive, false for fail/negative. escalation_effectiveness: 1-5 integer (5=most effective, 1=least). Keep rationale under 25 words each.`;
}
