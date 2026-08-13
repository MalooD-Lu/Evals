'use client';

import { useState, useEffect, useRef, useMemo, Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogFooter, DialogDescription } from '@/components/ui/dialog';
import { AlertDialog, AlertDialogContent, AlertDialogHeader, AlertDialogTitle, AlertDialogDescription, AlertDialogFooter, AlertDialogCancel, AlertDialogAction } from '@/components/ui/alert-dialog';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Progress } from '@/components/ui/progress';
import { toast } from 'sonner';
import { Loader2, Upload, LogOut, Check, X, ChevronRight, Users, LayoutDashboard, ListChecks, Headphones, FileAudio, Sparkles, ArrowLeft, Plus, ShieldCheck, Trash2, Info, Share2, Download } from 'lucide-react';

// Whether the AI review tab and Industry Metrics show is now decided per-campaign
// (campaign.needs_ai_review / campaign.needs_industry_review), set at upload time.

const AI_METRICS = [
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
const HUMAN_METRICS = [
  { key: 'flow_and_tone', label: 'Flow & tone', type: 'scale5' },
  { key: 'entity_recognition', label: 'Entity recognition', type: 'passfail' },
  { key: 'naturalness', label: 'Naturalness', type: 'scale5' },
  { key: 'prosody', label: 'Prosody', type: 'scale5' },
  { key: 'pronunciation', label: 'Pronunciation', type: 'passfail' },
  { key: 'coherence', label: 'Coherence', type: 'scale5' },
];
const INDUSTRY_METRICS = [
  { key: 'regulation_adherence', label: 'Regulation adherence', type: 'passfail' },
  { key: 'mirrors_standard_caller', label: 'Mirrors standard caller', type: 'scale5' },
  { key: 'outcome_delivery', label: 'Outcome delivery', type: 'scale5' },
];
const FAILURE_TYPES = {
  ASR_error: ['Proper_noun','Number','Accent','Background_noise','Crosstalk','Low_SNR','Truncation'],
  Wrong_intent: ['Ambiguous_utterance','Mid-call_topic_switch','Compound_intent','Out_of_domain'],
  Policy_gap: ['Missing_scenario','Edge_case','Language_switch','Vertical_specific_gap'],
  Policy_violation: ['Ignored_rule','Wrong_priority','Contradicted_earlier_turn'],
  Hallucination: ['Invented_fact','Misquoted_tool_output','False_eligibility','Fabricated_entity'],
  Tool_failure: ['Timeout','Wrong_lookup','No_result_handled_badly','Auth_error'],
  Caller_triggered: ['Adversarial','Mumbled','Non-native_speaker','Switched_language','Gave_contradictory_info'],
};
const RECOVERY_TYPES = ['Re-asked','Rephrased','Escalated','Summarized_and_confirmed','Ignored','Hallucinated_past_it'];
const RECOVERY_OUTCOMES = ['Recovered_fully','Recovered_partially','Failed_to_recover','Not_attempted'];
const SENTIMENT_SHIFTS = ['Positive','Neutral','Negative','Already_negative'];

// ---------- API ----------
async function api(path, opts = {}) {
  const res = await fetch(`/api${path}`, { credentials: 'include', ...opts });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

// ---------- Login ----------
function Login({ onLogin }) {
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setLoading(true);
    try {
      const { user } = await api('/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, name, password }) });
      toast.success(`Welcome, ${user.name}`);
      onLogin(user);
    } catch (e) { toast.error(e.message); } finally { setLoading(false); }
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-slate-50 to-slate-100 p-4">
      <Card className="w-full max-w-md shadow-lg">
        <CardHeader>
          <div className="flex items-center gap-2 mb-2">
            <div className="p-2 rounded-lg bg-primary text-primary-foreground"><Headphones className="w-5 h-5" /></div>
            <CardTitle className="text-2xl">Voice Eval</CardTitle>
          </div>
          <CardDescription>Sign in to label voice agent calls. First user becomes admin.</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={submit} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="email">Email</Label>
              <Input id="email" type="email" required value={email} onChange={e => setEmail(e.target.value)} placeholder="you@company.com" />
            </div>
            <div className="space-y-2">
              <Label htmlFor="name">Name (optional)</Label>
              <Input id="name" value={name} onChange={e => setName(e.target.value)} placeholder="Your name" />
            </div>
            <div className="space-y-2">
              <Label htmlFor="password">Password</Label>
              <Input id="password" type="password" required value={password} onChange={e => setPassword(e.target.value)} placeholder="••••••••" />
            </div>
            <Button type="submit" className="w-full" disabled={loading}>
              {loading ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : null}
              Continue
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}

// ---------- Shell ----------
function Shell({ user, onLogout, children, nav }) {
  return (
    <div className="min-h-screen bg-slate-50">
      <header className="bg-white border-b sticky top-0 z-40">
        <div className="max-w-7xl mx-auto px-6 py-3 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="p-1.5 rounded-md bg-primary text-primary-foreground"><Headphones className="w-4 h-4" /></div>
            <div>
              <div className="font-semibold text-sm">Voice Agent Eval</div>
              <div className="text-xs text-muted-foreground">{user.role === 'admin' ? 'Admin console' : 'Evaluator workspace'}</div>
            </div>
            {nav}
          </div>
          <div className="flex items-center gap-3">
            <div className="text-right">
              <div className="text-sm font-medium">{user.name}</div>
              <div className="text-xs text-muted-foreground">{user.email} · {user.role}</div>
            </div>
            <Button size="sm" variant="outline" onClick={onLogout}><LogOut className="w-3.5 h-3.5 mr-1.5" />Logout</Button>
          </div>
        </div>
      </header>
      <main className="max-w-7xl mx-auto p-6">{children}</main>
    </div>
  );
}

// ---------- Admin: Campaigns ----------
function AdminHome({ onOpenCampaign, onOpenEvaluators, onOpenInsights, onOpenFailures }) {
  const [campaigns, setCampaigns] = useState([]);
  const [loading, setLoading] = useState(true);
  const [createOpen, setCreateOpen] = useState(false);
  const [totalFailures, setTotalFailures] = useState(null);

  async function load() {
    setLoading(true);
    try { const { campaigns } = await api('/campaigns'); setCampaigns(campaigns); }
    catch (e) { toast.error(e.message); } finally { setLoading(false); }
  }
  useEffect(() => { load(); api('/failures/overview').then(d => setTotalFailures(d.total_failures)).catch(() => {}); }, []);

  const totalCalls = campaigns.reduce((s, c) => s + c.total_calls, 0);
  const totalEval = campaigns.reduce((s, c) => s + c.evaluated_calls, 0);

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Campaigns</h1>
          <p className="text-sm text-muted-foreground">Upload calls, run AI labeling, and manage evaluators.</p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" onClick={onOpenEvaluators}><Users className="w-4 h-4 mr-2" />Users</Button>
          <Button onClick={() => setCreateOpen(true)}><Plus className="w-4 h-4 mr-2" />New campaign</Button>
        </div>
      </div>

      <div className="grid grid-cols-5 gap-4">
        <StatCard label="Total campaigns" value={campaigns.length} icon={<LayoutDashboard className="w-4 h-4" />} />
        <StatCard label="Total calls" value={totalCalls} icon={<FileAudio className="w-4 h-4" />} />
        <StatCard label="Evaluations locked" value={totalEval} icon={<ShieldCheck className="w-4 h-4" />} />
        <StatCard label="Processing" value={campaigns.reduce((s, c) => s + c.processing_calls, 0)} icon={<Loader2 className="w-4 h-4" />} />
        <StatCard label="Total failures" value={totalFailures ?? '—'} icon={<X className="w-4 h-4" />} onClick={onOpenFailures} />
      </div>

      <Card>
        <CardContent className="p-0">
          {loading ? (
            <div className="p-8 text-center text-muted-foreground"><Loader2 className="w-4 h-4 animate-spin inline mr-2" />Loading…</div>
          ) : campaigns.length === 0 ? (
            <div className="p-12 text-center text-muted-foreground">
              <FileAudio className="w-10 h-10 mx-auto mb-3 opacity-40" />
              <div className="font-medium mb-1">No campaigns yet</div>
              <div className="text-sm">Create your first campaign by uploading a zip of call recordings.</div>
            </div>
          ) : (
            <table className="w-full text-sm">
              <thead className="border-b bg-slate-50 text-xs uppercase tracking-wide text-muted-foreground">
                <tr><th className="text-left p-3 font-medium">Campaign</th><th className="text-left p-3 font-medium">Agent</th><th className="text-left p-3 font-medium">Vertical</th><th className="text-left p-3 font-medium">Calls</th><th className="text-left p-3 font-medium">Progress</th><th className="p-3"></th></tr>
              </thead>
              <tbody>
                {campaigns.map(c => (
                  <tr key={c.id} className="border-b hover:bg-slate-50 cursor-pointer" onClick={() => onOpenCampaign(c.id)}>
                    <td className="p-3 font-medium">{c.name}<div className="text-xs text-muted-foreground font-normal mt-0.5 line-clamp-1">{c.jtbd_summary || '—'}</div></td>
                    <td className="p-3">{c.agent_name}</td>
                    <td className="p-3">{c.vertical ? <Badge variant="secondary">{c.vertical}</Badge> : <span className="text-muted-foreground">—</span>}</td>
                    <td className="p-3">{c.ready_calls} / {c.total_calls} <span className="text-xs text-muted-foreground">ready</span></td>
                    <td className="p-3 w-48">
                      <div className="space-y-1">
                        <Progress value={c.total_calls ? (c.evaluated_calls / c.total_calls) * 100 : 0} className="h-1.5" />
                        <div className="text-xs text-muted-foreground">{c.evaluated_calls} locked</div>
                      </div>
                    </td>
                    <td className="p-3"><Button variant="ghost" size="sm" onClick={(e) => { e.stopPropagation(); onOpenInsights(c.id); }}>Insights</Button><ChevronRight className="w-4 h-4 text-muted-foreground inline" /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>

      <CreateCampaignDialog open={createOpen} onOpenChange={setCreateOpen} onCreated={() => { setCreateOpen(false); load(); }} />
    </div>
  );
}

function StatCard({ label, value, icon, onClick }) {
  return (
    <Card className={onClick ? 'cursor-pointer hover:shadow-md hover:border-slate-300 transition' : ''} onClick={onClick}>
      <CardContent className="p-4">
        <div className="flex items-center justify-between mb-1">
          <div className="text-xs uppercase tracking-wide text-muted-foreground">{label}</div>
          <div className="text-muted-foreground">{icon}</div>
        </div>
        <div className="text-2xl font-bold">{value}</div>
        {onClick && <div className="text-[10px] text-blue-600 mt-0.5">Click to view →</div>}
      </CardContent>
    </Card>
  );
}

function CreateCampaignDialog({ open, onOpenChange, onCreated }) {
  const [name, setName] = useState('');
  const [agentName, setAgentName] = useState('');
  const [vertical, setVertical] = useState('');
  const [prompt, setPrompt] = useState('');
  const [zipFile, setZipFile] = useState(null);
  const [needsAiReview, setNeedsAiReview] = useState('false');
  const [needsIndustryReview, setNeedsIndustryReview] = useState('false');
  const [loading, setLoading] = useState(false);

  async function submit(e) {
    e.preventDefault();
    if (!zipFile) { toast.error('Zip file required'); return; }
    setLoading(true);
    try {
      // Client-direct upload to Vercel Blob — bypasses the 4.5 MB serverless body limit.
      const { upload } = await import('@vercel/blob/client');
      const blob = await upload(`uploads/${Date.now()}-${zipFile.name}`, zipFile, {
        access: 'public',
        handleUploadUrl: '/api/blob/upload-token',
        contentType: 'application/zip',
      });
      const res = await api('/campaigns', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, agent_name: agentName, vertical, agent_prompt: prompt, zip_url: blob.url, needs_ai_review: needsAiReview === 'true', needs_industry_review: needsIndustryReview === 'true' }) });
      if (res.calls_created === 0) {
        toast.error(`Campaign created, but 0 of ${res.folders_found ?? 0} folders in the zip could be turned into calls. ${res.warning || 'Check that each folder has one audio file and one .txt transcript.'}`, { duration: 15000 });
      } else if (res.warning) {
        toast.warning(`Campaign created · ${res.calls_created} of ${res.folders_found} calls · ${res.warning}`, { duration: 12000 });
      } else {
        toast.success(`Campaign created · ${res.calls_created} calls · AI labeling running…`);
      }
      setName(''); setAgentName(''); setVertical(''); setPrompt(''); setZipFile(null); setNeedsAiReview('false'); setNeedsIndustryReview('false');
      onCreated();
    } catch (e) { toast.error(e.message); } finally { setLoading(false); }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>New campaign</DialogTitle>
          <DialogDescription>Zip must contain one subfolder per call, each with an audio file (.mp3/.wav/.mp4/.m4a/.aac/.ogg) and a .txt transcript</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5"><Label>Campaign name</Label><Input required value={name} onChange={e => setName(e.target.value)} placeholder="Q3 collections eval" /></div>
            <div className="space-y-1.5"><Label>Agent name</Label><Input required value={agentName} onChange={e => setAgentName(e.target.value)} placeholder="CollectAgent v2" /></div>
          </div>
          <div className="space-y-1.5">
            <Label>Vertical (optional)</Label>
            <Select value={vertical} onValueChange={setVertical}>
              <SelectTrigger><SelectValue placeholder="None" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="debt_collection">Debt collection</SelectItem>
                <SelectItem value="recruitment">Recruitment</SelectItem>
                <SelectItem value="saas">SaaS</SelectItem>
                <SelectItem value="healthcare">Healthcare</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label>Evaluators review AI metrics?</Label>
              <Select value={needsAiReview} onValueChange={setNeedsAiReview}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="false">No</SelectItem><SelectItem value="true">Yes</SelectItem></SelectContent>
              </Select>
              <div className="text-xs text-muted-foreground">You can turn this on for these calls later — click No for now if unsure.</div>
            </div>
            <div className="space-y-1.5">
              <Label>Industry metrics needed?</Label>
              <Select value={needsIndustryReview} onValueChange={setNeedsIndustryReview}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="false">No</SelectItem><SelectItem value="true">Yes</SelectItem></SelectContent>
              </Select>
              <div className="text-xs text-muted-foreground">Regulation/compliance metrics for this vertical. Can also be set later.</div>
            </div>
          </div>
          <div className="space-y-1.5">
            <Label>Agent system prompt</Label>
            <Textarea required value={prompt} onChange={e => setPrompt(e.target.value)} rows={6} placeholder="You are a friendly debt collection agent…" />
          </div>
          <div className="space-y-1.5">
            <Label>Calls zip file</Label>
            <Input required type="file" accept=".zip" onChange={e => setZipFile(e.target.files?.[0] || null)} />
            <div className="text-xs text-muted-foreground">Each subfolder = one call. Files: any audio file (.mp3/.wav/.mp4/.m4a/.aac/.ogg) + any .txt transcript</div>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={loading}>{loading ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Upload className="w-4 h-4 mr-2" />}Create & label</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function AdminCampaignDetail({ campaignId, onBack, onOpenCall }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState(new Set());
  const [assignOpen, setAssignOpen] = useState(false);

  async function load() {
    setLoading(true);
    try { const d = await api(`/campaigns/${campaignId}`); setData(d); }
    catch (e) { toast.error(e.message); } finally { setLoading(false); }
  }
  useEffect(() => { load(); const t = setInterval(load, 5000); return () => clearInterval(t); }, [campaignId]);

  function toggle(id) {
    const s = new Set(selected); s.has(id) ? s.delete(id) : s.add(id); setSelected(s);
  }

  async function toggleFlag(field, current) {
    try {
      await api(`/campaigns/${campaignId}/review-flags`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ [field]: !current }) });
      toast.success('Updated');
      load();
    } catch (e) { toast.error(e.message); }
  }

  if (loading && !data) return <div className="text-center py-16 text-muted-foreground"><Loader2 className="w-4 h-4 animate-spin inline mr-2" />Loading…</div>;
  if (!data) return null;
  const { campaign, calls } = data;

  return (
    <div className="space-y-4">
      <Button variant="ghost" size="sm" onClick={onBack}><ArrowLeft className="w-4 h-4 mr-1.5" />Back</Button>
      <div className="flex items-start justify-between">
        <div>
          <h1 className="text-2xl font-bold">{campaign.name}</h1>
          <div className="text-sm text-muted-foreground mt-1">
            <span className="font-medium">{campaign.agent_name}</span>
            {campaign.vertical && <> · <Badge variant="secondary">{campaign.vertical}</Badge></>}
          </div>
          <div className="flex gap-2 mt-2">
            <Badge
              variant={campaign.needs_ai_review ? 'default' : 'outline'}
              className="cursor-pointer"
              onClick={() => toggleFlag('needs_ai_review', campaign.needs_ai_review)}
              title="Click to toggle whether evaluators review AI-generated metrics for this campaign"
            >
              AI review: {campaign.needs_ai_review ? 'On' : 'Off'}
            </Badge>
            <Badge
              variant={campaign.needs_industry_review ? 'default' : 'outline'}
              className="cursor-pointer"
              onClick={() => toggleFlag('needs_industry_review', campaign.needs_industry_review)}
              title="Click to toggle whether Industry Metrics apply to this campaign"
            >
              Industry metrics: {campaign.needs_industry_review ? 'On' : 'Off'}
            </Badge>
          </div>
          {campaign.jtbd_summary && <div className="mt-2 text-sm bg-blue-50 border border-blue-100 text-blue-900 rounded-md p-3 max-w-2xl"><Sparkles className="w-3.5 h-3.5 inline mr-1.5" />{campaign.jtbd_summary}</div>}
        </div>
        <div className="flex gap-2">
          <Button variant="outline" onClick={() => window.open(`/api/campaigns/${campaignId}/export`, '_blank')}><Download className="w-4 h-4 mr-2" />Export to Excel</Button>
          <Button disabled={selected.size === 0} onClick={() => setAssignOpen(true)}><Users className="w-4 h-4 mr-2" />Assign selected ({selected.size})</Button>
        </div>
      </div>

      <Card>
        <CardContent className="p-0">
          <table className="w-full text-sm">
            <thead className="border-b bg-slate-50 text-xs uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="p-3 w-8"></th>
                <th className="text-left p-3 font-medium">Call ID</th>
                <th className="text-left p-3 font-medium">Status</th>
                <th className="text-left p-3 font-medium">Assigned to</th>
                <th className="text-left p-3 font-medium">Evaluation</th>
                <th className="p-3"></th>
              </tr>
            </thead>
            <tbody>
              {calls.map(c => (
                <tr key={c.id} className="border-b hover:bg-slate-50">
                  <td className="p-3"><input type="checkbox" checked={selected.has(c.id)} onChange={() => toggle(c.id)} disabled={!!c.assigned_to} /></td>
                  <td className="p-3 font-mono text-xs">{c.external_id}</td>
                  <td className="p-3">
                    {c.upload_status === 'ready' && <Badge className="bg-emerald-100 text-emerald-800 hover:bg-emerald-100">Labeled</Badge>}
                    {c.upload_status === 'pending' && <Badge variant="secondary"><Loader2 className="w-3 h-3 mr-1 animate-spin" />Labeling…</Badge>}
                    {c.upload_status === 'error' && <Badge variant="destructive">Error</Badge>}
                  </td>
                  <td className="p-3">{c.assigned_to ? c.assigned_to.name : <span className="text-muted-foreground">—</span>}</td>
                  <td className="p-3">
                    {c.evaluation_status === 'locked' && <Badge className="bg-blue-100 text-blue-800 hover:bg-blue-100">Locked</Badge>}
                    {c.evaluation_status === 'in_progress' && <Badge variant="outline">In progress</Badge>}
                    {!c.evaluation_status && <span className="text-muted-foreground">—</span>}
                  </td>
                  <td className="p-3 text-right">
                    <Button size="sm" variant="outline" onClick={() => onOpenCall(c.id, c.evaluation_id)}>Open</Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </CardContent>
      </Card>

      <AssignDialog open={assignOpen} onOpenChange={setAssignOpen} campaignId={campaignId} callIds={[...selected]} onDone={() => { setAssignOpen(false); setSelected(new Set()); load(); }} />
    </div>
  );
}

function AssignDialog({ open, onOpenChange, campaignId, callIds, onDone }) {
  const [evaluators, setEvaluators] = useState([]);
  const [selectedEv, setSelectedEv] = useState('');
  const [jobName, setJobName] = useState('');
  const [loading, setLoading] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);

  async function load() {
    try { const { users } = await api('/users'); setEvaluators(users.filter(u => u.role === 'evaluator')); } catch (e) { toast.error(e.message); }
  }
  useEffect(() => { if (open) load(); }, [open]);

  async function submit() {
    if (!selectedEv) { toast.error('Pick an evaluator'); return; }
    setLoading(true);
    try {
      await api('/jobs', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ campaign_id: campaignId, evaluator_id: selectedEv, call_ids: callIds, name: jobName || undefined }) });
      toast.success(`Assigned ${callIds.length} calls`); onDone();
    } catch (e) { toast.error(e.message); } finally { setLoading(false); }
  }

  return (
    <>
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader><DialogTitle>Assign {callIds.length} calls</DialogTitle></DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label>Evaluator</Label>
            <Select value={selectedEv} onValueChange={setSelectedEv}>
              <SelectTrigger><SelectValue placeholder="Pick an evaluator" /></SelectTrigger>
              <SelectContent>
                {evaluators.map(e => <SelectItem key={e.id} value={e.id}>{e.name} · {e.email}</SelectItem>)}
              </SelectContent>
            </Select>
            <Button variant="link" size="sm" className="px-0 h-auto" onClick={() => setInviteOpen(true)}>+ Invite new evaluator</Button>
          </div>
          <div className="space-y-1.5"><Label>Job name (optional)</Label><Input value={jobName} onChange={e => setJobName(e.target.value)} placeholder="Sprint 1 batch" /></div>
        </div>
        <DialogFooter><Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button><Button onClick={submit} disabled={loading || !selectedEv}>Assign</Button></DialogFooter>
      </DialogContent>
    </Dialog>
    <InviteDialog open={inviteOpen} onOpenChange={setInviteOpen} onCreated={() => { setInviteOpen(false); load(); }} />
    </>
  );
}

function InviteDialog({ open, onOpenChange, onCreated }) {
  const [email, setEmail] = useState(''); const [name, setName] = useState(''); const [role, setRole] = useState('evaluator'); const [password, setPassword] = useState('');
  async function submit() {
    if (!password) { toast.error('Set a password for this user'); return; }
    try { await api('/users', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, name, role, password }) }); toast.success('Created'); setEmail(''); setName(''); setPassword(''); onCreated(); }
    catch (e) { toast.error(e.message); }
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader><DialogTitle>Invite user</DialogTitle><DialogDescription>Share the email and password with them so they can sign in.</DialogDescription></DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5"><Label>Email</Label><Input type="email" value={email} onChange={e => setEmail(e.target.value)} /></div>
          <div className="space-y-1.5"><Label>Name</Label><Input value={name} onChange={e => setName(e.target.value)} /></div>
          <div className="space-y-1.5"><Label>Password</Label><Input type="password" value={password} onChange={e => setPassword(e.target.value)} placeholder="Set an initial password" /></div>
          <div className="space-y-1.5"><Label>Role</Label>
            <Select value={role} onValueChange={setRole}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>
              <SelectItem value="evaluator">Evaluator</SelectItem><SelectItem value="admin">Admin</SelectItem>
            </SelectContent></Select>
          </div>
        </div>
        <DialogFooter><Button onClick={submit}>Create</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ResetPasswordDialog({ user, onOpenChange, onDone }) {
  const [password, setPassword] = useState('');
  useEffect(() => { setPassword(''); }, [user]);
  async function submit() {
    if (!password) { toast.error('Enter a new password'); return; }
    try {
      await api(`/users/${user.id}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password }) });
      toast.success(`Password updated for ${user.email}`);
      onDone();
    } catch (e) { toast.error(e.message); }
  }
  return (
    <Dialog open={!!user} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader><DialogTitle>Reset password</DialogTitle><DialogDescription>{user ? `Set a new password for ${user.email}` : ''}</DialogDescription></DialogHeader>
        <div className="space-y-1.5"><Label>New password</Label><Input type="password" value={password} onChange={e => setPassword(e.target.value)} placeholder="New password" /></div>
        <DialogFooter><Button onClick={submit}>Update password</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ---------- Users view (all users, admins + evaluators) ----------
function EvaluatorsList({ onBack, onSwitch }) {
  const [users, setUsers] = useState([]);
  const [stats, setStats] = useState({});
  const [inviteOpen, setInviteOpen] = useState(false);
  const [resetPwUser, setResetPwUser] = useState(null);
  const [deleteUser, setDeleteUser] = useState(null);
  async function load() {
    try {
      const { users } = await api('/users');
      setUsers(users);
      const { evaluators } = await api('/evaluators');
      const s = {}; evaluators.forEach(e => s[e.id] = e); setStats(s);
    } catch (e) { toast.error(e.message); }
  }
  useEffect(() => { load(); }, []);

  async function changeRole(userId, newRole) {
    try {
      await api(`/users/${userId}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ role: newRole }) });
      toast.success('Role updated');
      load();
    } catch (e) { toast.error(e.message); }
  }

  async function confirmDelete() {
    if (!deleteUser) return;
    try {
      await api(`/users/${deleteUser.id}`, { method: 'DELETE' });
      toast.success(`Deleted ${deleteUser.email}`);
      setDeleteUser(null);
      load();
    } catch (e) { toast.error(e.message); }
  }

  return (
    <div className="space-y-4">
      <Button variant="ghost" size="sm" onClick={onBack}><ArrowLeft className="w-4 h-4 mr-1.5" />Back</Button>
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold">Users</h1>
          <p className="text-sm text-muted-foreground">Add users by email, set a password, and assign a role. Share the password with them so they can sign in.</p>
        </div>
        <Button onClick={() => setInviteOpen(true)}><Plus className="w-4 h-4 mr-2" />Add user</Button>
      </div>
      <Card>
        <CardContent className="p-0">
          <table className="w-full text-sm">
            <thead className="border-b bg-slate-50 text-xs uppercase text-muted-foreground">
              <tr>
                <th className="text-left p-3">Name</th>
                <th className="text-left p-3">Email</th>
                <th className="text-left p-3">Role</th>
                <th className="text-left p-3">Calls locked</th>
                <th className="text-left p-3">Call minutes</th>
                <th className="text-left p-3">Accuracy</th>
                <th className="p-3"></th>
              </tr>
            </thead>
            <tbody>
              {users.map(u => {
                const s = stats[u.id];
                return (
                  <tr key={u.id} className="border-b">
                    <td className="p-3 font-medium">{u.name}</td>
                    <td className="p-3">{u.email}</td>
                    <td className="p-3">
                      <Select value={u.role} onValueChange={v => changeRole(u.id, v)}>
                        <SelectTrigger className="h-7 w-32 text-xs"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="admin">admin</SelectItem>
                          <SelectItem value="evaluator">evaluator</SelectItem>
                        </SelectContent>
                      </Select>
                    </td>
                    <td className="p-3">{u.role === 'evaluator' ? (s?.calls_evaluated ?? 0) : <span className="text-muted-foreground">—</span>}</td>
                    <td className="p-3">{u.role === 'evaluator' ? (s?.minutes_evaluated ?? 0) : <span className="text-muted-foreground">—</span>}</td>
                    <td className="p-3">
                      {u.role === 'evaluator' ? (
                        s?.accuracy !== null && s?.accuracy !== undefined
                          ? <span className="font-medium">{s.accuracy}% <span className="text-xs text-muted-foreground">({s.qa_count})</span></span>
                          : <span className="text-muted-foreground text-xs">not QA&apos;d</span>
                      ) : <span className="text-muted-foreground">—</span>}
                    </td>
                    <td className="p-3 text-right space-x-1.5">
                      <Button size="sm" variant="outline" onClick={() => setResetPwUser(u)}>Reset password</Button>
                      <Button size="sm" variant="outline" onClick={() => onSwitch(u.id)}>Login as</Button>
                      <Button size="sm" variant="outline" className="text-red-600 hover:text-red-700" onClick={() => setDeleteUser(u)}><Trash2 className="w-3.5 h-3.5" /></Button>
                    </td>
                  </tr>
                );
              })}
              {users.length === 0 && <tr><td colSpan={7} className="p-8 text-center text-muted-foreground">No users yet.</td></tr>}
            </tbody>
          </table>
        </CardContent>
      </Card>
      <InviteDialog open={inviteOpen} onOpenChange={setInviteOpen} onCreated={() => { setInviteOpen(false); load(); }} />
      <ResetPasswordDialog user={resetPwUser} onOpenChange={(v) => !v && setResetPwUser(null)} onDone={() => setResetPwUser(null)} />
      <AlertDialog open={!!deleteUser} onOpenChange={(v) => !v && setDeleteUser(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {deleteUser?.email}?</AlertDialogTitle>
            <AlertDialogDescription>This removes their account and login. It doesn&apos;t delete their past evaluations or QA history. This can&apos;t be undone.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction className="bg-red-600 hover:bg-red-700" onClick={confirmDelete}>Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

// ---------- Failures Overview (all campaigns) ----------
function FailuresOverview({ onBack, onOpenCall }) {
  const [data, setData] = useState(null);
  useEffect(() => { api('/failures/overview').then(setData).catch(e => toast.error(e.message)); }, []);

  if (!data) return <div className="text-muted-foreground"><Loader2 className="w-4 h-4 inline animate-spin mr-2" />Loading…</div>;

  return (
    <div className="space-y-4">
      <Button variant="ghost" size="sm" onClick={onBack}><ArrowLeft className="w-4 h-4 mr-1.5" />Back</Button>
      <div>
        <h1 className="text-2xl font-bold">Failures across all campaigns</h1>
        <p className="text-sm text-muted-foreground">{data.total_failures} failure event{data.total_failures === 1 ? '' : 's'} logged across {data.calls.length} call{data.calls.length === 1 ? '' : 's'}. Click a call to open it.</p>
      </div>
      <Card>
        <CardContent className="p-0">
          {data.calls.length === 0 ? (
            <div className="p-12 text-center text-muted-foreground">
              <Check className="w-10 h-10 mx-auto mb-3 opacity-40" />
              No failures logged yet.
            </div>
          ) : (
            <table className="w-full text-sm">
              <thead className="border-b bg-slate-50 text-xs uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="text-left p-3 font-medium">Call ID</th>
                  <th className="text-left p-3 font-medium">Campaign</th>
                  <th className="text-left p-3 font-medium">Failures logged</th>
                  <th className="p-3"></th>
                </tr>
              </thead>
              <tbody>
                {data.calls.map(c => (
                  <tr key={c.call_id} className="border-b hover:bg-slate-50 cursor-pointer" onClick={() => onOpenCall(c.call_id, c.evaluation_id)}>
                    <td className="p-3 font-mono text-xs">{c.external_id}</td>
                    <td className="p-3">{c.campaign_name}</td>
                    <td className="p-3"><Badge variant="destructive">{c.failure_count}</Badge></td>
                    <td className="p-3 text-right"><ChevronRight className="w-4 h-4 text-muted-foreground inline" /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

// ---------- Insights ----------
function InsightsView({ campaignId, onBack }) {
  const [data, setData] = useState(null);
  useEffect(() => { api(`/campaigns/${campaignId}/insights`).then(setData).catch(e => toast.error(e.message)); }, [campaignId]);
  if (!data) return <div className="text-muted-foreground"><Loader2 className="w-4 h-4 inline animate-spin mr-2" />Loading…</div>;
  return (
    <div className="space-y-6">
      <Button variant="ghost" size="sm" onClick={onBack}><ArrowLeft className="w-4 h-4 mr-1.5" />Back</Button>
      <h1 className="text-2xl font-bold">Insights</h1>
      <div className="grid grid-cols-3 gap-4">
        <StatCard label="Total calls" value={data.total_calls} icon={<FileAudio className="w-4 h-4" />} />
        <StatCard label="Failure events" value={data.total_failures} icon={<X className="w-4 h-4" />} />
        <StatCard label="AI-labeled metrics" value={Object.values(data.ai).reduce((s, m) => s + m.total, 0)} icon={<Sparkles className="w-4 h-4" />} />
      </div>

      <Card>
        <CardHeader><CardTitle className="text-base">AI-checked metric distributions</CardTitle></CardHeader>
        <CardContent className="grid grid-cols-2 gap-4">
          {Object.entries(data.ai).map(([k, m]) => (
            <MetricDistBar key={k} name={m.label} data={m} />
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-base">Human metric distributions</CardTitle></CardHeader>
        <CardContent className="grid grid-cols-2 gap-4">
          {Object.entries(data.human).map(([k, m]) => (
            <MetricDistBar key={k} name={m.label} data={m} />
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-base">Failure events by root type</CardTitle></CardHeader>
        <CardContent>
          {Object.keys(data.failures_by_type).length === 0 ? <div className="text-sm text-muted-foreground">No failures logged.</div> : (
            <div className="space-y-2">
              {Object.entries(data.failures_by_type).map(([t, count]) => {
                const pct = data.total_failures ? (count / data.total_failures) * 100 : 0;
                return (
                  <div key={t} className="flex items-center gap-3">
                    <div className="w-56 text-sm">{t}</div>
                    <div className="flex-1 bg-slate-100 rounded h-6 overflow-hidden"><div className="h-full bg-red-400" style={{ width: `${pct}%` }} /></div>
                    <div className="text-sm font-medium w-10 text-right">{count}</div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function MetricDistBar({ name, data }) {
  if (data.buckets) {
    return (
      <div>
        <div className="text-sm font-medium mb-1">{name} <span className="text-xs text-muted-foreground font-normal">({data.total})</span></div>
        <div className="flex gap-1 h-6">
          {[1, 2, 3, 4, 5].map(b => {
            const pct = data.total ? (data.buckets[b] / data.total) * 100 : 0;
            const colors = ['bg-red-300', 'bg-orange-300', 'bg-yellow-300', 'bg-lime-300', 'bg-emerald-400'];
            return <div key={b} className="flex-1 bg-slate-100 rounded overflow-hidden relative">
              <div className={colors[b - 1]} style={{ width: `${pct}%`, height: '100%' }} />
              <div className="absolute inset-0 text-[10px] flex items-center justify-center text-slate-700 font-medium">{b}: {data.buckets[b]}</div>
            </div>;
          })}
        </div>
      </div>
    );
  }
  const total = data.total || 1;
  const passPct = (data.pass / total) * 100;
  return (
    <div>
      <div className="text-sm font-medium mb-1">{name} <span className="text-xs text-muted-foreground font-normal">({data.total})</span></div>
      <div className="flex h-6 rounded overflow-hidden bg-slate-100">
        <div className="bg-emerald-400 flex items-center justify-center text-xs text-white font-medium" style={{ width: `${passPct}%` }}>{data.pass > 0 && data.pass}</div>
        <div className="bg-red-400 flex items-center justify-center text-xs text-white font-medium" style={{ width: `${100 - passPct}%` }}>{data.fail > 0 && data.fail}</div>
      </div>
    </div>
  );
}

// ---------- Evaluator: My Jobs ----------
function EvaluatorHome({ onOpenCall }) {
  const [jobs, setJobs] = useState([]);
  useEffect(() => { api('/jobs').then(d => setJobs(d.jobs)).catch(e => toast.error(e.message)); }, []);
  const [selJob, setSelJob] = useState(null);
  const [jobData, setJobData] = useState(null);
  useEffect(() => { if (selJob) api(`/jobs/${selJob}`).then(setJobData); else setJobData(null); }, [selJob]);

  if (selJob && jobData) {
    return (
      <div className="space-y-4">
        <Button variant="ghost" size="sm" onClick={() => setSelJob(null)}><ArrowLeft className="w-4 h-4 mr-1.5" />Back to jobs</Button>
        <div>
          <h1 className="text-2xl font-bold">{jobData.job.name}</h1>
          <p className="text-sm text-muted-foreground">{jobData.campaign?.name} · {jobData.campaign?.agent_name}</p>
        </div>
        <Card>
          <CardContent className="p-0">
            <table className="w-full text-sm">
              <thead className="border-b bg-slate-50 text-xs uppercase text-muted-foreground">
                <tr><th className="text-left p-3">Call</th><th className="text-left p-3">Status</th><th className="p-3"></th></tr>
              </thead>
              <tbody>
                {jobData.calls.map(c => (
                  <tr key={c.id} className="border-b hover:bg-slate-50">
                    <td className="p-3 font-mono text-xs">{c.external_id}</td>
                    <td className="p-3">
                      {c.evaluation_status === 'locked' && <Badge className="bg-blue-100 text-blue-800">Locked</Badge>}
                      {c.evaluation_status === 'in_progress' && <Badge variant="outline">In progress</Badge>}
                      {!c.evaluation_status && <Badge variant="secondary">Pending</Badge>}
                      {c.upload_status !== 'ready' && <span className="ml-2 text-xs text-muted-foreground">(labeling…)</span>}
                    </td>
                    <td className="p-3 text-right"><Button size="sm" disabled={c.upload_status !== 'ready'} onClick={() => onOpenCall(c.id, jobData.job.id)}>Open</Button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold">My jobs</h1>
      {jobs.length === 0 ? <Card><CardContent className="p-12 text-center text-muted-foreground"><ListChecks className="w-10 h-10 mx-auto mb-3 opacity-40" />No jobs assigned yet.</CardContent></Card> : (
        <div className="grid grid-cols-2 gap-4">
          {jobs.map(j => (
            <Card key={j.id} className="cursor-pointer hover:shadow-md transition" onClick={() => setSelJob(j.id)}>
              <CardHeader><CardTitle className="text-base">{j.name}</CardTitle><CardDescription>{j.campaign_name}</CardDescription></CardHeader>
              <CardContent>
                <div className="text-sm space-y-2">
                  <div className="flex justify-between"><span className="text-muted-foreground">Calls</span><span className="font-medium">{j.total_calls}</span></div>
                  <div className="flex justify-between"><span className="text-muted-foreground">Locked</span><span className="font-medium">{j.locked_calls}</span></div>
                  <Progress value={j.total_calls ? (j.locked_calls / j.total_calls) * 100 : 0} className="h-1.5" />
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}

// ---------- Call Workspace ----------
function CallWorkspace({ callId, jobId, isAdmin, onBack, onNext }) {
  const [callData, setCallData] = useState(null);
  const [evaluation, setEvaluation] = useState(null);
  const [ailabels, setAilabels] = useState([]);
  const [humanAnswers, setHumanAnswers] = useState({});
  const [failureEvents, setFailureEvents] = useState([]);
  const [tab, setTab] = useState('human');
  const [showPrompt, setShowPrompt] = useState(false);
  const [showFailure, setShowFailure] = useState(false);
  const [viewFailure, setViewFailure] = useState(null);
  const [loading, setLoading] = useState(true);

  async function loadAll() {
    setLoading(true);
    try {
      const cd = await api(`/calls/${callId}`);
      setCallData(cd);
      setAilabels(cd.ailabels);
      if (!isAdmin && jobId) {
        const { evaluation } = await api('/evaluations/start', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ call_id: callId, job_id: jobId }) });
        setEvaluation(evaluation);
        const ev = await api(`/evaluations/${evaluation.id}`);
        setEvaluation(ev.evaluation); setAilabels(ev.ailabels);
        const ha = {}; ev.human_answers.forEach(a => ha[a.metric_name] = a); setHumanAnswers(ha);
        setFailureEvents(ev.failure_events);
      } else if (isAdmin && jobId) {
        // if admin viewing an existing evaluation
        const ev = await api(`/evaluations/${jobId}`).catch(() => null);
        if (ev?.evaluation) { setEvaluation(ev.evaluation); setAilabels(ev.ailabels); const ha={};ev.human_answers.forEach(a=>ha[a.metric_name]=a); setHumanAnswers(ha); setFailureEvents(ev.failure_events); }
      }
    } catch (e) { toast.error(e.message); }
    finally { setLoading(false); }
  }
  useEffect(() => { loadAll(); }, [callId]);

  async function setAiVerdict(ailabelId, verdict) {
    const optim = ailabels.map(a => a.id === ailabelId ? { ...a, evaluator_verdict: verdict } : a); setAilabels(optim);
    try {
      const r = await api(`/evaluations/${evaluation.id}/ai-verdict`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ailabel_id: ailabelId, verdict }) });
      setEvaluation({ ...evaluation, ai_review_complete: r.ai_review_complete });
    } catch (e) { toast.error(e.message); }
  }
  async function setHumanAnswer(metric, value) {
    setHumanAnswers({ ...humanAnswers, [metric]: { ...(humanAnswers[metric] || {}), metric_name: metric, value } });
    try {
      const r = await api(`/evaluations/${evaluation.id}/human-answer`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ metric_name: metric, value }) });
      setEvaluation({ ...evaluation, human_metrics_complete: r.human_metrics_complete });
    } catch (e) { toast.error(e.message); }
  }
  async function markNoFailures() {
    try { await api(`/evaluations/${evaluation.id}/mark-no-failures`, { method: 'POST' }); setEvaluation({ ...evaluation, failure_events_complete: true }); toast.success('Marked: no failures'); } catch (e) { toast.error(e.message); }
  }
  async function lockCall() {
    try { await api(`/evaluations/${evaluation.id}/lock`, { method: 'POST' }); toast.success('Locked!'); onNext?.(); } catch (e) { toast.error(e.message); }
  }
  async function unlockCall() {
    try { await api(`/evaluations/${evaluation.id}/unlock`, { method: 'POST' }); toast.success('Unlocked — the evaluator can edit this call again.'); loadAll(); } catch (e) { toast.error(e.message); }
  }
  async function shareCall() {
    const params = new URLSearchParams();
    params.set('callId', callId);
    if (evaluation?.id) params.set('evalId', evaluation.id);
    const url = `${window.location.origin}/?${params.toString()}`;
    try {
      await navigator.clipboard.writeText(url);
      toast.success('Link copied — share it with another admin');
    } catch (e) {
      toast.error('Could not copy link — your browser may be blocking clipboard access');
    }
  }
  async function qaHumanAnswer(answerId, verdict) {
    try { await api('/qa/human-answer', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ answer_id: answerId, verdict }) }); toast.success('QA saved'); loadAll(); } catch (e) { toast.error(e.message); }
  }
  async function qaAiVerdict(ailabelId, verdict) {
    try { await api('/qa/ai-verdict', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ailabel_id: ailabelId, verdict }) }); toast.success('QA saved'); loadAll(); } catch (e) { toast.error(e.message); }
  }

  if (loading || !callData) return <div className="text-muted-foreground py-16 text-center"><Loader2 className="w-4 h-4 animate-spin inline mr-2" />Loading call…</div>;
  const { call, campaign, transcript } = callData;
  const locked = evaluation?.status === 'locked';
  const showIndustry = !!campaign?.needs_industry_review;
  const showAiReview = !!campaign?.needs_ai_review;
  const allComplete = (showAiReview ? evaluation?.ai_review_complete : true) && evaluation?.human_metrics_complete && evaluation?.failure_events_complete;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <Button variant="ghost" size="sm" onClick={onBack}><ArrowLeft className="w-4 h-4 mr-1.5" />Back</Button>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => setShowPrompt(true)}><Info className="w-3.5 h-3.5 mr-1.5" />View prompt</Button>
          {isAdmin && <Button variant="outline" size="sm" onClick={shareCall}><Share2 className="w-3.5 h-3.5 mr-1.5" />Share call</Button>}
          {!isAdmin && !locked && evaluation && <Button size="sm" disabled={!allComplete} onClick={lockCall}><ShieldCheck className="w-3.5 h-3.5 mr-1.5" />Lock and next</Button>}
          {locked && <Badge className="bg-blue-100 text-blue-800">Locked</Badge>}
          {locked && isAdmin && evaluation && <Button variant="outline" size="sm" onClick={unlockCall}>Unlock for editing</Button>}
        </div>
      </div>

      <div className="grid grid-cols-5 gap-4">
        <div className="col-span-3 space-y-4">
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm flex items-center gap-2"><Headphones className="w-4 h-4" />Audio · {call.external_id}</CardTitle>
            </CardHeader>
            <CardContent>
              <audio controls className="w-full" src={`/api/calls/${call.id}/audio`} />
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-2"><CardTitle className="text-sm">Transcript</CardTitle></CardHeader>
            <CardContent>
              <pre className="text-xs whitespace-pre-wrap font-mono max-h-96 overflow-auto bg-slate-50 p-3 rounded border">{transcript || '(empty)'}</pre>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-2"><CardTitle className="text-sm">Agent context</CardTitle></CardHeader>
            <CardContent className="text-sm space-y-1">
              <div><span className="text-muted-foreground">Agent:</span> <span className="font-medium">{campaign?.agent_name}</span></div>
              {campaign?.vertical && <div><span className="text-muted-foreground">Vertical:</span> <Badge variant="secondary">{campaign.vertical}</Badge></div>}
              {campaign?.jtbd_summary && <div className="mt-2 text-xs bg-blue-50 border border-blue-100 rounded p-2 text-blue-900"><Sparkles className="w-3 h-3 inline mr-1" />{campaign.jtbd_summary}</div>}
            </CardContent>
          </Card>
        </div>

        <div className="col-span-2">
          <Card className="sticky top-24">
            <CardHeader className="pb-2">
              <div className="flex items-center justify-between">
                <CardTitle className="text-sm">Evaluation</CardTitle>
                {evaluation && (
                  <div className="flex gap-1">
                    {showAiReview && <Badge variant={evaluation.ai_review_complete ? 'default' : 'outline'} className="text-[10px]">AI {evaluation.ai_review_complete ? '✓' : ''}</Badge>}
                    <Badge variant={evaluation.human_metrics_complete ? 'default' : 'outline'} className="text-[10px]">Human {evaluation.human_metrics_complete ? '✓' : ''}</Badge>
                    <Badge variant={evaluation.failure_events_complete ? 'default' : 'outline'} className="text-[10px]">Failures {evaluation.failure_events_complete ? '✓' : ''}</Badge>
                  </div>
                )}
              </div>
            </CardHeader>
            <CardContent>
              <Tabs value={tab} onValueChange={setTab}>
                <TabsList className={`grid w-full ${showAiReview ? 'grid-cols-3' : 'grid-cols-2'}`}>
                  {showAiReview && <TabsTrigger value="ai">AI review</TabsTrigger>}
                  <TabsTrigger value="human">Human</TabsTrigger>
                  <TabsTrigger value="failures">Failures</TabsTrigger>
                </TabsList>
                {showAiReview && (
                <TabsContent value="ai" className="space-y-2 max-h-[500px] overflow-auto pr-1">
                  {ailabels.length === 0 && <div className="text-sm text-muted-foreground p-4 text-center">Not yet labeled</div>}
                  {AI_METRICS.map(m => {
                    const label = ailabels.find(a => a.metric_name === m.key);
                    if (!label) return null;
                    return (
                      <div key={m.key} className="border rounded-md p-2.5 text-sm">
                        <div className="flex items-center justify-between mb-1">
                          <div className="font-medium">{m.label}</div>
                          <div className="text-xs bg-slate-100 rounded px-1.5 py-0.5">AI: <b>{m.type === 'boolean' ? (label.ai_value ? '✓' : '✗') : label.ai_value}</b></div>
                        </div>
                        <div className="text-xs text-muted-foreground mb-2">{label.ai_rationale}</div>
                        {!isAdmin && !locked && (
                          <div className="flex gap-1">
                            <Button size="sm" variant={label.evaluator_verdict === 'confirmed' ? 'default' : 'outline'} className="h-7 px-2 text-xs flex-1" onClick={() => setAiVerdict(label.id, 'confirmed')}><Check className="w-3 h-3 mr-1" />Confirm</Button>
                            <Button size="sm" variant={label.evaluator_verdict === 'overridden' ? 'destructive' : 'outline'} className="h-7 px-2 text-xs flex-1" onClick={() => setAiVerdict(label.id, 'overridden')}><X className="w-3 h-3 mr-1" />Override</Button>
                          </div>
                        )}
                        {locked && label.evaluator_verdict && (
                          <div className="flex items-center justify-between">
                            <Badge variant={label.evaluator_verdict === 'confirmed' ? 'default' : 'destructive'}>{label.evaluator_verdict}</Badge>
                            {isAdmin && (
                              <div className="flex gap-1">
                                <Button size="sm" variant={label.qa_verdict === 'correct' ? 'default' : 'outline'} className="h-6 text-xs" onClick={() => qaAiVerdict(label.id, 'correct')}>✓</Button>
                                <Button size="sm" variant={label.qa_verdict === 'incorrect' ? 'destructive' : 'outline'} className="h-6 text-xs" onClick={() => qaAiVerdict(label.id, 'incorrect')}>✗</Button>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </TabsContent>
                )}

                <TabsContent value="human" className="space-y-3 max-h-[500px] overflow-auto pr-1">
                  {[...HUMAN_METRICS, ...(showIndustry ? INDUSTRY_METRICS : [])].map(m => (
                    <HumanMetricRow key={m.key} metric={m} answer={humanAnswers[m.key]} disabled={locked || isAdmin} onChange={v => setHumanAnswer(m.key, v)} isAdmin={isAdmin} locked={locked} onQA={qaHumanAnswer} />
                  ))}
                </TabsContent>

                <TabsContent value="failures" className="space-y-2 max-h-[500px] overflow-auto pr-1">
                  {failureEvents.map(fe => (
                    <div key={fe.id} className="border rounded p-2 text-xs cursor-pointer hover:bg-slate-50 hover:border-slate-300 transition" onClick={() => setViewFailure(fe)}>
                      <div className="flex items-center justify-between"><span className="font-mono">{fe.failure_event_id}</span><Badge variant="outline">{fe.root_failure_type}</Badge></div>
                      <div className="mt-1 text-muted-foreground">{fe.root_failure_subtype} · turn {fe.root_failure_turn}</div>
                      <div className="mt-1 text-[10px] text-blue-600">Click to view full details →</div>
                    </div>
                  ))}
                  {!isAdmin && !locked && (
                    <>
                      <Button size="sm" variant="outline" className="w-full" onClick={() => setShowFailure(true)}><Plus className="w-3.5 h-3.5 mr-1.5" />Add failure event</Button>
                      {failureEvents.length === 0 && !evaluation?.failure_events_complete && <Button size="sm" className="w-full" onClick={markNoFailures}><Check className="w-3.5 h-3.5 mr-1.5" />Mark: no failures in this call</Button>}
                    </>
                  )}
                </TabsContent>
              </Tabs>
            </CardContent>
          </Card>
        </div>
      </div>

      <Dialog open={showPrompt} onOpenChange={setShowPrompt}>
        <DialogContent className="max-w-3xl">
          <DialogHeader><DialogTitle>Agent system prompt</DialogTitle></DialogHeader>
          <pre className="text-xs whitespace-pre-wrap font-mono max-h-[70vh] overflow-auto bg-slate-50 p-3 rounded border">{campaign?.agent_prompt}</pre>
        </DialogContent>
      </Dialog>

      <FailureDialog open={showFailure} onOpenChange={setShowFailure} onCreate={async (payload) => {
        try { const { failure_event } = await api(`/evaluations/${evaluation.id}/failure-event`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) }); setFailureEvents([...failureEvents, failure_event]); setEvaluation({ ...evaluation, failure_events_complete: true }); setShowFailure(false); toast.success('Failure logged'); }
        catch (e) { toast.error(e.message); }
      }} />
      <FailureDetailDialog failure={viewFailure} onOpenChange={(v) => !v && setViewFailure(null)} />
    </div>
  );
}

function HumanMetricRow({ metric, answer, disabled, onChange, isAdmin, locked, onQA }) {
  return (
    <div className="border rounded-md p-2.5 text-sm">
      <div className="flex items-center justify-between mb-2">
        <div className="font-medium">{metric.label}</div>
        {locked && isAdmin && answer && (
          <div className="flex gap-1">
            <Button size="sm" variant={answer.review_verdict === 'correct' ? 'default' : 'outline'} className="h-6 text-xs" onClick={() => onQA(answer.id, 'correct')}>✓</Button>
            <Button size="sm" variant={answer.review_verdict === 'incorrect' ? 'destructive' : 'outline'} className="h-6 text-xs" onClick={() => onQA(answer.id, 'incorrect')}>✗</Button>
          </div>
        )}
      </div>
      {metric.type === 'passfail' ? (
        <div className="flex gap-1">
          <Button size="sm" variant={answer?.value === 'pass' ? 'default' : 'outline'} className="h-7 flex-1" disabled={disabled} onClick={() => onChange('pass')}>Pass</Button>
          <Button size="sm" variant={answer?.value === 'fail' ? 'destructive' : 'outline'} className="h-7 flex-1" disabled={disabled} onClick={() => onChange('fail')}>Fail</Button>
        </div>
      ) : (
        <div className="flex gap-1">
          {[1, 2, 3, 4, 5].map(n => (
            <Button key={n} size="sm" variant={Number(answer?.value) === n ? 'default' : 'outline'} className="h-7 flex-1" disabled={disabled} onClick={() => onChange(n)}>{n}</Button>
          ))}
        </div>
      )}
    </div>
  );
}

function DetailRow({ label, value }) {
  return (
    <div className="space-y-0.5">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="text-sm font-medium">{value === '' || value === null || value === undefined || value === false ? <span className="text-muted-foreground font-normal">—</span> : String(value)}</div>
    </div>
  );
}

function FailureDetailDialog({ failure, onOpenChange }) {
  if (!failure) return <Dialog open={false} onOpenChange={onOpenChange}><DialogContent /></Dialog>;
  const f = failure;
  return (
    <Dialog open={!!failure} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[85vh] overflow-auto">
        <DialogHeader>
          <DialogTitle className="font-mono text-base">{f.failure_event_id}</DialogTitle>
          <DialogDescription>Everything the evaluator filled in for this failure event.</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-4">
          <DetailRow label="Root failure type" value={f.root_failure_type} />
          <DetailRow label="Subtype" value={f.root_failure_subtype} />
          <DetailRow label="Root failure turn" value={f.root_failure_turn} />
          <DetailRow label="Cascade depth" value={f.cascade_depth} />
          <DetailRow label="Cascade turn IDs" value={f.cascade_turn_ids} />
          <DetailRow label="Caused by caller?" value={f.caller_triggered ? 'Yes' : 'No'} />
          <DetailRow label="Did the agent try to fix it?" value={f.recovery_attempted ? 'Yes' : 'No'} />
          <DetailRow label="Recovery type" value={f.recovery_type} />
          <DetailRow label="Did the fix work?" value={f.recovery_outcome} />
          <DetailRow label="Did the caller notice?" value={f.failure_surfaced_to_caller ? 'Yes' : 'No'} />
          <DetailRow label="Caller sentiment shift" value={f.caller_sentiment_shift} />
          <DetailRow label="Gap or Violation?" value={f.policy_gap_or_violation} />
          <DetailRow label="Annotator confidence" value={f.annotator_confidence} />
          <div className="col-span-2"><DetailRow label="Vertical context / notes" value={f.vertical_context} /></div>
        </div>
        <DialogFooter><Button variant="outline" onClick={() => onOpenChange(false)}>Close</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function FailureDialog({ open, onOpenChange, onCreate }) {
  const [f, setF] = useState({ root_failure_type: '', root_failure_subtype: '', root_failure_turn: 0, caller_triggered: false, cascade_depth: 0, cascade_turn_ids: '', recovery_attempted: false, recovery_type: '', recovery_outcome: '', failure_surfaced_to_caller: false, caller_sentiment_shift: '', policy_gap_or_violation: 'N/A', vertical_context: '', annotator_confidence: 'Medium' });
  function up(k, v) { setF({ ...f, [k]: v }); }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[85vh] overflow-auto">
        <DialogHeader><DialogTitle>Log failure event</DialogTitle></DialogHeader>
        <div className="grid grid-cols-2 gap-3 text-sm">
          <div className="space-y-1"><Label>Root failure type</Label><Select value={f.root_failure_type} onValueChange={v => setF({ ...f, root_failure_type: v, root_failure_subtype: '' })}><SelectTrigger><SelectValue placeholder="Select" /></SelectTrigger><SelectContent>{Object.keys(FAILURE_TYPES).map(t => <SelectItem key={t} value={t}>{t}</SelectItem>)}</SelectContent></Select></div>
          <div className="space-y-1"><Label>Subtype</Label><Select value={f.root_failure_subtype} onValueChange={v => up('root_failure_subtype', v)} disabled={!f.root_failure_type}><SelectTrigger><SelectValue placeholder="Select" /></SelectTrigger><SelectContent>{(FAILURE_TYPES[f.root_failure_type] || []).map(s => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent></Select></div>
          <div className="space-y-1"><Label>Root failure turn</Label><Input type="number" value={f.root_failure_turn} onChange={e => up('root_failure_turn', e.target.value)} /></div>
          <div className="space-y-1"><Label>Cascade depth</Label><Input type="number" value={f.cascade_depth} onChange={e => up('cascade_depth', e.target.value)} /></div>
          <div className="space-y-1 col-span-2"><Label>Cascade turn ids (comma-sep)</Label><Input value={f.cascade_turn_ids} onChange={e => up('cascade_turn_ids', e.target.value)} placeholder="3,4,5" /></div>
          <div className="space-y-1"><Label>Caller triggered</Label><Select value={String(f.caller_triggered)} onValueChange={v => up('caller_triggered', v === 'true')}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="false">No</SelectItem><SelectItem value="true">Yes</SelectItem></SelectContent></Select></div>
          <div className="space-y-1"><Label>Recovery attempted</Label><Select value={String(f.recovery_attempted)} onValueChange={v => up('recovery_attempted', v === 'true')}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="false">No</SelectItem><SelectItem value="true">Yes</SelectItem></SelectContent></Select></div>
          <div className="space-y-1"><Label>Recovery type</Label><Select value={f.recovery_type} onValueChange={v => up('recovery_type', v)}><SelectTrigger><SelectValue placeholder="Select" /></SelectTrigger><SelectContent>{RECOVERY_TYPES.map(x => <SelectItem key={x} value={x}>{x}</SelectItem>)}</SelectContent></Select></div>
          <div className="space-y-1"><Label>Recovery outcome</Label><Select value={f.recovery_outcome} onValueChange={v => up('recovery_outcome', v)}><SelectTrigger><SelectValue placeholder="Select" /></SelectTrigger><SelectContent>{RECOVERY_OUTCOMES.map(x => <SelectItem key={x} value={x}>{x}</SelectItem>)}</SelectContent></Select></div>
          <div className="space-y-1"><Label>Surfaced to caller</Label><Select value={String(f.failure_surfaced_to_caller)} onValueChange={v => up('failure_surfaced_to_caller', v === 'true')}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="false">No</SelectItem><SelectItem value="true">Yes</SelectItem></SelectContent></Select></div>
          <div className="space-y-1"><Label>Caller sentiment shift</Label><Select value={f.caller_sentiment_shift} onValueChange={v => up('caller_sentiment_shift', v)}><SelectTrigger><SelectValue placeholder="Select" /></SelectTrigger><SelectContent>{SENTIMENT_SHIFTS.map(x => <SelectItem key={x} value={x}>{x}</SelectItem>)}</SelectContent></Select></div>
          <div className="space-y-1"><Label>Policy gap or violation</Label><Select value={f.policy_gap_or_violation} onValueChange={v => up('policy_gap_or_violation', v)}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="Gap">Gap</SelectItem><SelectItem value="Violation">Violation</SelectItem><SelectItem value="N/A">N/A</SelectItem></SelectContent></Select></div>
          <div className="space-y-1"><Label>Confidence</Label><Select value={f.annotator_confidence} onValueChange={v => up('annotator_confidence', v)}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="High">High</SelectItem><SelectItem value="Medium">Medium</SelectItem><SelectItem value="Low">Low</SelectItem></SelectContent></Select></div>
          <div className="space-y-1 col-span-2"><Label>Vertical context (free text)</Label><Textarea value={f.vertical_context} onChange={e => up('vertical_context', e.target.value)} rows={2} /></div>
        </div>
        <DialogFooter><Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button><Button onClick={() => onCreate(f)} disabled={!f.root_failure_type || !f.root_failure_subtype}>Add</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ---------- Root ----------
function App() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [view, setView] = useState({ name: 'home' });

  useEffect(() => {
    api('/auth/me').then(({ user }) => {
      setUser(user);
      // Deep link: a shared "?callId=...&evalId=..." URL drops an admin straight into that call.
      if (user?.role === 'admin') {
        const callId = searchParams.get('callId');
        const evalId = searchParams.get('evalId');
        if (callId) setView({ name: 'call', callId, evalId: evalId || undefined });
      }
    }).catch(() => {}).finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Keep the URL in sync while an admin is viewing a specific call, so the link is shareable
  // and a refresh doesn't lose your place.
  useEffect(() => {
    if (!user || user.role !== 'admin') return;
    if (view.name === 'call' && view.callId) {
      const params = new URLSearchParams();
      params.set('callId', view.callId);
      if (view.evalId) params.set('evalId', view.evalId);
      router.replace(`?${params.toString()}`, { scroll: false });
    } else {
      router.replace('/', { scroll: false });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, user]);

  async function logout() { await api('/auth/logout', { method: 'POST' }); setUser(null); setView({ name: 'home' }); }
  async function switchTo(uid) {
    const { user } = await api('/auth/switch', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ user_id: uid }) });
    setUser(user); setView({ name: 'home' }); toast.success(`Now viewing as ${user.name}`);
  }

  if (loading) return <div className="min-h-screen flex items-center justify-center"><Loader2 className="w-6 h-6 animate-spin" /></div>;
  if (!user) return <Login onLogin={setUser} />;

  let content;
  if (user.role === 'admin') {
    if (view.name === 'campaign') content = <AdminCampaignDetail campaignId={view.id} onBack={() => setView({ name: 'home' })} onOpenCall={(cid, evalId) => setView({ name: 'call', callId: cid, evalId, from: 'campaign', fromId: view.id })} />;
    else if (view.name === 'evaluators') content = <EvaluatorsList onBack={() => setView({ name: 'home' })} onSwitch={switchTo} />;
    else if (view.name === 'insights') content = <InsightsView campaignId={view.id} onBack={() => setView({ name: 'home' })} />;
    else if (view.name === 'failures') content = <FailuresOverview onBack={() => setView({ name: 'home' })} onOpenCall={(cid, evalId) => setView({ name: 'call', callId: cid, evalId, from: 'failures' })} />;
    else if (view.name === 'call') content = <CallWorkspace callId={view.callId} jobId={view.evalId} isAdmin onBack={() => {
      if (view.from === 'failures') setView({ name: 'failures' });
      else if (view.from === 'campaign' && view.fromId) setView({ name: 'campaign', id: view.fromId });
      else setView({ name: 'home' });
    }} />;
    else content = <AdminHome onOpenCampaign={id => setView({ name: 'campaign', id })} onOpenEvaluators={() => setView({ name: 'evaluators' })} onOpenInsights={id => setView({ name: 'insights', id })} onOpenFailures={() => setView({ name: 'failures' })} />;
  } else {
    if (view.name === 'call') content = <CallWorkspace callId={view.callId} jobId={view.jobId} onBack={() => setView({ name: 'home' })} onNext={() => setView({ name: 'home' })} />;
    else content = <EvaluatorHome onOpenCall={(cid, jid) => setView({ name: 'call', callId: cid, jobId: jid })} />;
  }

  return <Shell user={user} onLogout={logout}>{content}</Shell>;
}

export default function Page() {
  return (
    <Suspense fallback={<div className="min-h-screen flex items-center justify-center"><Loader2 className="w-6 h-6 animate-spin" /></div>}>
      <App />
    </Suspense>
  );
}
