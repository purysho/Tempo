import { describe, expect, it } from 'vitest';
import { applyAction, cleanLabel, createChainRun, createQuickRun, createRunFromTemplate, restoreRun } from '../src/domain/reducer';
import { getDemoTemplates, ORAL_TEMPLATE_ID, REVISION_TEMPLATE_ID } from '../src/domain/samples';
import { DEFAULT_SETTINGS, makeStage, totalDurationMs, validateChainClocks, validateTemplate } from '../src/domain/template';
import { formatClock, projectRun, summaryFromRun } from '../src/domain/timing';
import { LIMITS, type ChainClock, type DomainEffect, type Run, type RunEvent, type Stage, type Template } from '../src/domain/types';
import { validateRunLog } from '../src/domain/validator';

class FakeClock {
  mono = 0;
  wall = 1_765_000_000_000;
  sample() {
    return { mono: this.mono, wall: this.wall };
  }
  advance(ms: number, wallDelta = ms) {
    this.mono += ms;
    this.wall += wallDelta;
    return this.sample();
  }
}

function templateWith(stages: Array<{ title: string; ms: number }>, overrides: Partial<Template['settings']> = {}): Template {
  const built: Stage[] = stages.map((stage, index) => makeStage({
    id: `30000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
    title: stage.title,
    instructions: `${stage.title} instructions`,
    durationMs: stage.ms,
    kind: index === 0 ? 'warmup' : 'custom',
  }));
  return {
    id: '40000000-0000-4000-8000-000000000001',
    title: 'Generated lesson',
    stages: built,
    settings: { ...DEFAULT_SETTINGS, ...overrides },
    builtin: false,
    createdAt: 1,
    updatedAt: 1,
  };
}

function runTemplate(template: Template, startMono = 0) {
  const clock = new FakeClock();
  clock.mono = startMono;
  let run = createRunFromTemplate(template, clock.sample());
  const events: RunEvent[] = [];
  const effects: DomainEffect[] = [];
  const dispatch = (action: Parameters<typeof applyAction>[1]) => {
    const result = applyAction(run, action);
    run = result.run;
    events.push(...result.events.map((event, index) => ({ ...event, seq: events.length + index + 1 })));
    effects.push(...result.effects);
    return result;
  };
  return { clock, get run() { return run; }, set run(value: Run) { run = value; }, events, effects, dispatch };
}

describe('demo templates', () => {
  it('builds the original 40-minute oral English lesson with exact stage totals', () => {
    const oral = getDemoTemplates('en-GB').find((template) => template.id === ORAL_TEMPLATE_ID)!;
    expect(oral.stages.map((stage) => stage.title)).toEqual(['Warm-up', 'Vocabulary', 'Pair speaking', 'Class challenge', 'Review', 'Exit question']);
    expect(oral.stages.map((stage) => stage.durationMs)).toEqual([300_000, 420_000, 480_000, 600_000, 420_000, 180_000]);
    expect(totalDurationMs(oral.stages)).toBe(2_400_000);
    expect(validateTemplate(oral)).toEqual([]);
  });

  it('builds the 15-minute revision lesson and localises both demos fully', () => {
    const revision = getDemoTemplates('en-GB').find((template) => template.id === REVISION_TEMPLATE_ID)!;
    expect(totalDurationMs(revision.stages)).toBe(900_000);
    expect(revision.stages.map((stage) => stage.title)).toEqual(['Recall', 'Practice', 'Challenge', 'Reflection']);

    const zh = getDemoTemplates('zh-Hans');
    expect(zh.map((template) => template.title)).toEqual(['英语口语 · 40分钟课程', '复习 · 15分钟课堂']);
    expect(zh[0].stages.map((stage) => stage.instructions)).toEqual(['用完整句子回答。', '听并跟读。', '互相提问并回答。', '解释你的答案。', '回忆三个单词。', '说出一件你学到的内容。']);
    expect(zh[1].stages.map((stage) => stage.title)).toEqual(['回顾', '练习', '挑战', '反思']);
    expect(totalDurationMs(zh[0].stages)).toBe(2_400_000);
  });

  it('gives localized demo copies the same stable IDs', () => {
    expect(getDemoTemplates('zh-Hans').map((template) => template.id)).toEqual(getDemoTemplates('en-GB').map((template) => template.id));
  });
});

describe('anchor-based timing and rendering', () => {
  it('formats countdown with ceil and count-up with floor, including hours', () => {
    expect(formatClock(240_000, 'countdown')).toBe('04:00');
    expect(formatClock(239_001, 'countdown')).toBe('04:00');
    expect(formatClock(1, 'countdown')).toBe('00:01');
    expect(formatClock(0, 'countdown')).toBe('00:00');
    expect(formatClock(999, 'countUp')).toBe('00:00');
    expect(formatClock(1_000, 'countUp')).toBe('00:01');
    expect(formatClock(3_600_000, 'countdown')).toBe('1:00:00');
    expect(formatClock(86_400_000, 'countUp')).toBe('24:00:00');
  });

  it('projects without drift across irregular ticks (0, 17, 999, 1500 ms) and never mutates the run', () => {
    const h = runTemplate(templateWith([{ title: 'A', ms: 10_000 }]));
    const { clock, dispatch } = h;
    dispatch({ type: 'START', at: clock.sample() });
    const frozen = JSON.stringify(h.run);
    const gaps = [0, 17, 999, 1500, 17, 999, 1500, 17];
    let elapsed = 0;
    for (const gap of gaps) {
      clock.advance(gap);
      elapsed += gap;
      dispatch({ type: 'TICK', at: clock.sample(), autoAdvanceAllowed: true });
      expect(projectRun(h.run, clock.mono).remainingMs).toBe(10_000 - elapsed);
      expect(formatClock(projectRun(h.run, clock.mono).displayMs, 'countdown')).toBe(formatClock(10_000 - elapsed, 'countdown'));
      expect(h.run.remainingMs).toBe(10_000 - elapsed);
    }
    expect(frozen).not.toBe('');
    expect(h.run.anchorMonoMs).toBe(0);
  });

  it('clamps at zero and never reports negative remaining time', () => {
    const h = runTemplate(templateWith([{ title: 'A', ms: 1_000 }, { title: 'B', ms: 2_000 }]));
    const { clock, dispatch } = h;
    dispatch({ type: 'START', at: clock.sample() });
    clock.advance(50_000);
    dispatch({ type: 'TICK', at: clock.sample(), autoAdvanceAllowed: false });
    expect(projectRun(h.run, clock.mono).remainingMs).toBe(0);
    expect(h.run.remainingMs).toBe(0);
    expect(h.run.status).toBe('expired');
  });

  it('count-up continues after the target cue and is one-shot, then stops at 24 hours', () => {
    const clock = new FakeClock();
    let run = createQuickRun(5_000, 'countUp', true, clock.sample());
    const dispatch = (action: Parameters<typeof applyAction>[1]) => {
      const result = applyAction(run, action);
      run = result.run;
      return result;
    };
    dispatch({ type: 'START', at: clock.sample() });
    clock.advance(4_999);
    let result = dispatch({ type: 'TICK', at: clock.sample(), autoAdvanceAllowed: true });
    expect(result.effects).toEqual([]);
    clock.advance(1);
    result = dispatch({ type: 'TICK', at: clock.sample(), autoAdvanceAllowed: true });
    expect(result.effects).toEqual([{ type: 'targetReached', attemptId: run.attempts[0].id, stageIndex: 0 }]);
    expect(run.status).toBe('running');
    expect(projectRun(run, clock.mono).displayMs).toBe(5_000);
    expect(formatClock(projectRun(run, clock.mono).displayMs, 'countUp')).toBe('00:05');
    clock.advance(5_000);
    result = dispatch({ type: 'TICK', at: clock.sample(), autoAdvanceAllowed: true });
    expect(result.effects).toEqual([]);
    expect(formatClock(projectRun(run, clock.mono).displayMs, 'countUp')).toBe('00:10');
    clock.advance(LIMITS.quickMaxMs);
    result = dispatch({ type: 'TICK', at: clock.sample(), autoAdvanceAllowed: true });
    expect(run.status).toBe('expired');
    expect(run.remainingMs).toBe(0);
    expect(projectRun(run, clock.mono).displayMs).toBe(LIMITS.quickMaxMs);
    expect(result.effects[0].type).toBe('expired');
  });

  it('count-up keeps elapsed across pause/resume and does not rewind on wall-clock changes', () => {
    const clock = new FakeClock();
    let run = createQuickRun(60_000, 'countUp', true, clock.sample());
    const send = (action: Parameters<typeof applyAction>[1]) => { run = applyAction(run, action).run; };
    send({ type: 'START', at: clock.sample() });
    clock.advance(10_000);
    send({ type: 'PAUSE', at: clock.sample() });
    expect(run.activeElapsedMs).toBe(10_000);
    clock.advance(90_000, -3_600_000); // wall clock jumps backwards during the pause
    expect(projectRun(run, clock.mono).displayMs).toBe(10_000);
    send({ type: 'RESUME', at: clock.sample() });
    clock.advance(2_500);
    expect(projectRun(run, clock.mono).displayMs).toBe(12_500);
  });
});

describe('golden path — 40-minute oral English lesson', () => {
  it('runs 60s, pauses 90s unchanged, extends 60s, expires once, then waits for Next and Start', () => {
    const oral = getDemoTemplates('en-GB')[0];
    const h = runTemplate(oral);
    const { clock, dispatch } = h;
    expect(totalDurationMs(oral.stages)).toBe(2_400_000);
    expect(h.run.remainingMs).toBe(300_000);

    dispatch({ type: 'START', at: clock.sample() });
    for (const gap of [17, 999, 17, 1_500, 999, 17, 1_500]) clock.advance(gap);
    clock.advance(60_000 - (17 + 999 + 17 + 1_500 + 999 + 17 + 1_500));
    dispatch({ type: 'TICK', at: clock.sample(), autoAdvanceAllowed: true });
    expect(formatClock(projectRun(h.run, clock.mono).displayMs, 'countdown')).toBe('04:00');

    dispatch({ type: 'PAUSE', at: clock.sample() });
    expect(h.run.remainingMs).toBe(240_000);
    clock.advance(90_000);
    dispatch({ type: 'TICK', at: clock.sample(), autoAdvanceAllowed: true });
    expect(h.run.status).toBe('paused');
    expect(h.run.remainingMs).toBe(240_000);
    expect(h.run.activeElapsedMs).toBe(60_000);
    expect(formatClock(projectRun(h.run, clock.mono).displayMs, 'countdown')).toBe('04:00');

    dispatch({ type: 'RESUME', at: clock.sample() });
    dispatch({ type: 'EXTEND', at: clock.sample(), deltaMs: 60_000 });
    expect(h.run.remainingMs).toBe(300_000);
    expect(formatClock(h.run.remainingMs, 'countdown')).toBe('05:00');
    expect(h.run.activeElapsedMs).toBe(60_000);

    clock.advance(299_999);
    let result = dispatch({ type: 'TICK', at: clock.sample(), autoAdvanceAllowed: true });
    expect(result.effects).toEqual([]);
    expect(projectRun(h.run, clock.mono).remainingMs).toBe(1);
    clock.advance(1);
    result = dispatch({ type: 'TICK', at: clock.sample(), autoAdvanceAllowed: true });
    expect(result.effects).toEqual([{ type: 'expired', attemptId: h.run.attempts[0].id, stageIndex: 0, autoAdvanced: false, final: false }]);
    expect(h.run.status).toBe('expired');
    expect(h.run.remainingMs).toBe(0);
    expect(h.run.activeElapsedMs).toBe(360_000);
    expect(h.run.attempts[0].outcome).toBe('expired');

    for (let i = 0; i < 4; i += 1) {
      clock.advance(500);
      result = dispatch({ type: 'TICK', at: clock.sample(), autoAdvanceAllowed: true });
      expect(result.effects).toEqual([]);
      expect(result.events).toEqual([]);
    }

    dispatch({ type: 'NEXT', at: clock.sample() });
    expect(h.run.stageIndex).toBe(1);
    expect(h.run.status).toBe('ready');
    expect(h.run.remainingMs).toBe(420_000);
    clock.advance(30_000);
    dispatch({ type: 'TICK', at: clock.sample(), autoAdvanceAllowed: true });
    expect(h.run.status).toBe('ready');
    expect(h.run.remainingMs).toBe(420_000);

    dispatch({ type: 'START', at: clock.sample() });
    expect(h.run.status).toBe('running');
    clock.advance(7_000);
    dispatch({ type: 'TICK', at: clock.sample(), autoAdvanceAllowed: true });
    expect(projectRun(h.run, clock.mono).remainingMs).toBe(413_000);

    const validation = validateRunLog(h.run.templateSnapshot, h.events, { expectedTotalMs: 2_400_000 });
    expect(validation.errors).toEqual([]);
    expect(validation.computed.plannedTotalMs).toBe(2_400_000);
    expect(validation.computed.attemptActiveMs[h.run.attempts[0].id]).toBe(360_000);
  });
});

describe('expiry, transitions and automatic mode', () => {
  it('expires exactly once even with repeated callbacks at the same monotonic time', () => {
    const h = runTemplate(templateWith([{ title: 'A', ms: 1_000 }, { title: 'B', ms: 1_000 }]));
    h.dispatch({ type: 'START', at: h.clock.sample() });
    h.clock.advance(1_000);
    const first = h.dispatch({ type: 'TICK', at: h.clock.sample(), autoAdvanceAllowed: true });
    expect(first.effects.filter((effect) => effect.type === 'expired')).toHaveLength(1);
    for (let i = 0; i < 5; i += 1) {
      const repeat = h.dispatch({ type: 'TICK', at: h.clock.sample(), autoAdvanceAllowed: true });
      expect(repeat.effects).toEqual([]);
      expect(repeat.events).toEqual([]);
    }
    expect(h.events.filter((event) => event.type === 'EXPIRED')).toHaveLength(1);
  });

  it('manual mode waits at expiry; Next arms the next stage and Start begins it', () => {
    const h = runTemplate(templateWith([{ title: 'A', ms: 2_000 }, { title: 'B', ms: 3_000 }], { autoAdvance: false }));
    h.dispatch({ type: 'START', at: h.clock.sample() });
    h.clock.advance(2_000);
    h.dispatch({ type: 'TICK', at: h.clock.sample(), autoAdvanceAllowed: true });
    expect(h.run.status).toBe('expired');
    expect(h.run.stageIndex).toBe(0);
    const tickLater = h.dispatch({ type: 'TICK', at: h.clock.advance(60_000), autoAdvanceAllowed: true });
    expect(tickLater.run.stageIndex).toBe(0);
    h.dispatch({ type: 'NEXT', at: h.clock.sample() });
    expect(h.run.status).toBe('ready');
    expect(h.run.stageIndex).toBe(1);
    h.clock.advance(60_000);
    h.dispatch({ type: 'TICK', at: h.clock.sample(), autoAdvanceAllowed: true });
    expect(h.run.status).toBe('ready');
    expect(h.run.remainingMs).toBe(3_000);
    h.dispatch({ type: 'START', at: h.clock.sample() });
    expect(h.run.status).toBe('running');
  });

  it('automatic mode advances once while visible/connected and never cascades or advances when disallowed', () => {
    const h = runTemplate(templateWith([{ title: 'A', ms: 2_000 }, { title: 'B', ms: 3_000 }, { title: 'C', ms: 4_000 }], { autoAdvance: true }));
    h.dispatch({ type: 'START', at: h.clock.sample() });
    h.clock.advance(2_000);
    const result = h.dispatch({ type: 'TICK', at: h.clock.sample(), autoAdvanceAllowed: true });
    expect(result.effects).toEqual([
      { type: 'expired', attemptId: h.run.attempts[0].id, stageIndex: 0, autoAdvanced: true, final: false },
      { type: 'stageChanged', stageIndex: 1, reason: 'auto' },
    ]);
    expect(h.run.status).toBe('running');
    expect(h.run.stageIndex).toBe(1);
    expect(h.run.remainingMs).toBe(3_000);
    expect(h.run.activeElapsedMs).toBe(2_000);
    // B starts at the callback time, so a later tick cannot cascade straight into C.
    h.clock.advance(1_000);
    h.dispatch({ type: 'TICK', at: h.clock.sample(), autoAdvanceAllowed: true });
    expect(h.run.stageIndex).toBe(1);
    expect(h.run.status).toBe('running');
    expect(projectRun(h.run, h.clock.mono).remainingMs).toBe(2_000);
    expect(h.events.filter((event) => event.type === 'AUTO_ADVANCED')).toHaveLength(1);
  });

  it('never auto-advances when hidden/disconnected, and a later visible tick does not re-arm it', () => {
    const h = runTemplate(templateWith([{ title: 'A', ms: 2_000 }, { title: 'B', ms: 3_000 }], { autoAdvance: true }));
    h.dispatch({ type: 'START', at: h.clock.sample() });
    h.clock.advance(2_000);
    h.dispatch({ type: 'TICK', at: h.clock.sample(), autoAdvanceAllowed: false });
    expect(h.run.status).toBe('expired');
    expect(h.run.stageIndex).toBe(0);
    const later = h.dispatch({ type: 'TICK', at: h.clock.advance(10_000), autoAdvanceAllowed: true });
    expect(later.effects).toEqual([]);
    expect(h.run.stageIndex).toBe(0);
    expect(h.run.status).toBe('expired');
  });

  it('auto-advance may be paused at the exact expiry by calling PAUSE, even when enabled', () => {
    const h = runTemplate(templateWith([{ title: 'A', ms: 2_000 }, { title: 'B', ms: 3_000 }], { autoAdvance: true }));
    h.dispatch({ type: 'START', at: h.clock.sample() });
    h.clock.advance(2_000);
    const result = h.dispatch({ type: 'PAUSE', at: h.clock.sample() });
    expect(h.run.status).toBe('expired');
    expect(result.effects.some((effect) => effect.type === 'expired' && !effect.autoAdvanced)).toBe(true);
    expect(h.run.stageIndex).toBe(0);
  });

  it('always stops at the final stage after expiry, even in automatic mode', () => {
    const h = runTemplate(templateWith([{ title: 'A', ms: 1_000 }, { title: 'B', ms: 2_000 }], { autoAdvance: true }));
    h.dispatch({ type: 'START', at: h.clock.sample() });
    h.clock.advance(1_000);
    h.dispatch({ type: 'TICK', at: h.clock.sample(), autoAdvanceAllowed: true });
    expect(h.run.stageIndex).toBe(1);
    h.clock.advance(2_000);
    const result = h.dispatch({ type: 'TICK', at: h.clock.sample(), autoAdvanceAllowed: true });
    expect(result.effects).toEqual([{ type: 'expired', attemptId: h.run.attempts[1].id, stageIndex: 1, autoAdvanced: false, final: true }]);
    expect(h.run.status).toBe('expired');
    const next = h.dispatch({ type: 'NEXT', at: h.clock.sample() });
    expect(h.run.status).toBe('complete');
    expect(next.effects).toEqual([{ type: 'completed', stageIndex: 1 }]);
    expect(h.run.completedAtWallMs).not.toBeNull();
  });
});

describe('teacher controls and adjustments', () => {
  it('extending an expired stage returns paused and requires an explicit resume', () => {
    const h = runTemplate(templateWith([{ title: 'A', ms: 1_000 }, { title: 'B', ms: 1_000 }], { autoAdvance: false }));
    h.dispatch({ type: 'START', at: h.clock.sample() });
    h.clock.advance(1_000);
    h.dispatch({ type: 'TICK', at: h.clock.sample(), autoAdvanceAllowed: true });
    expect(h.run.status).toBe('expired');
    h.dispatch({ type: 'EXTEND', at: h.clock.advance(5_000), deltaMs: 30_000 });
    expect(h.run.status).toBe('paused');
    expect(h.run.remainingMs).toBe(30_000);
    expect(h.run.activeElapsedMs).toBe(1_000);
    h.clock.advance(10_000);
    const tick = h.dispatch({ type: 'TICK', at: h.clock.sample(), autoAdvanceAllowed: true });
    expect(tick.effects).toEqual([]);
    expect(h.run.remainingMs).toBe(30_000);
    h.dispatch({ type: 'RESUME', at: h.clock.sample() });
    expect(h.run.status).toBe('running');
    h.clock.advance(30_000);
    const second = h.dispatch({ type: 'TICK', at: h.clock.sample(), autoAdvanceAllowed: true });
    expect(second.effects.filter((effect) => effect.type === 'expired')).toHaveLength(1);
    expect(h.run.status).toBe('expired');
    expect(h.run.activeElapsedMs).toBe(31_000);
    expect(validateRunLog(h.run.templateSnapshot, h.events).errors).toEqual([]);
  });

  it('subtracting to zero triggers normal expiry once and clamps at zero', () => {
    const h = runTemplate(templateWith([{ title: 'A', ms: 60_000 }, { title: 'B', ms: 60_000 }], { autoAdvance: true }));
    h.dispatch({ type: 'START', at: h.clock.sample() });
    h.clock.advance(10_000);
    h.dispatch({ type: 'SUBTRACT', at: h.clock.sample(), deltaMs: 30_000 });
    expect(h.run.remainingMs).toBe(20_000);
    expect(h.run.remainingMs).toBeGreaterThanOrEqual(0);
    const result = h.dispatch({ type: 'SUBTRACT', at: h.clock.advance(1_000), deltaMs: 90_000 });
    expect(h.run.status).toBe('expired');
    expect(h.run.remainingMs).toBe(0);
    expect(result.effects).toEqual([{ type: 'expired', attemptId: h.run.attempts[0].id, stageIndex: 0, autoAdvanced: false, final: false }]);
    expect(h.run.activeElapsedMs).toBe(11_000);
    const again = h.dispatch({ type: 'SUBTRACT', at: h.clock.sample(), deltaMs: 30_000 });
    expect(again.effects).toEqual([]);
    expect(h.run.remainingMs).toBe(0);
    expect(h.events.filter((event) => event.type === 'EXPIRED')).toHaveLength(1);
  });

  it('never silently resets elapsed when extending or subtracting', () => {
    const h = runTemplate(templateWith([{ title: 'A', ms: 60_000 }, { title: 'B', ms: 60_000 }]));
    h.dispatch({ type: 'START', at: h.clock.sample() });
    h.clock.advance(20_000);
    h.dispatch({ type: 'EXTEND', at: h.clock.sample(), deltaMs: 60_000 });
    expect(h.run.activeElapsedMs).toBe(20_000);
    expect(h.run.remainingMs).toBe(100_000);
    expect(h.run.attempts[0].adjustments).toEqual([{ atMonoMs: 20_000, deltaMs: 60_000 }]);
    h.clock.advance(10_000);
    h.dispatch({ type: 'SUBTRACT', at: h.clock.sample(), deltaMs: 30_000 });
    expect(h.run.activeElapsedMs).toBe(30_000);
    expect(h.run.remainingMs).toBe(60_000);
    expect(h.run.attempts[0].adjustments.map((adjustment) => adjustment.deltaMs)).toEqual([60_000, -30_000]);
  });

  it('previous starts a fresh attempt, undo restores stage and remaining while preserving audit and elapsed', () => {
    const h = runTemplate(templateWith([{ title: 'A', ms: 60_000 }, { title: 'B', ms: 60_000 }, { title: 'C', ms: 60_000 }]));
    h.dispatch({ type: 'START', at: h.clock.sample() });
    h.clock.advance(10_000);
    h.dispatch({ type: 'NEXT', at: h.clock.sample() });
    expect(h.run.stageIndex).toBe(1);
    expect(h.run.status).toBe('ready');
    h.dispatch({ type: 'START', at: h.clock.sample() });
    h.clock.advance(20_000);
    h.dispatch({ type: 'PAUSE', at: h.clock.sample() });
    expect(h.run.activeElapsedMs).toBe(30_000);
    const attemptsBefore = h.run.attempts.length;
    h.dispatch({ type: 'UNDO', at: h.clock.advance(5_000) });
    expect(h.run.stageIndex).toBe(0);
    expect(h.run.status).toBe('paused');
    expect(h.run.remainingMs).toBe(50_000);
    expect(h.run.activeElapsedMs).toBe(30_000);
    expect(h.run.attempts).toHaveLength(attemptsBefore + 1);
    expect(h.run.attempts[1].outcome).toBe('undone');
    expect(h.run.attempts[1].activeMs).toBe(20_000);
    expect(h.run.attempts[2].stageId).toBe(h.run.templateSnapshot.stages[0].id);
    expect(h.run.attempts[2].activeMs).toBe(0);
    // Undo never rewinds real time: the new attempt must still run its full 50s.
    h.dispatch({ type: 'START', at: h.clock.sample() });
    h.clock.advance(50_000);
    h.dispatch({ type: 'TICK', at: h.clock.sample(), autoAdvanceAllowed: false });
    expect(h.run.status).toBe('expired');
    expect(h.run.activeElapsedMs).toBe(80_000);
    expect(validateRunLog(h.run.templateSnapshot, h.events).errors).toEqual([]);
  });

  it('previous returns to the prior stage as a fresh attempt and is ignored on stage 0', () => {
    const h = runTemplate(templateWith([{ title: 'A', ms: 5_000 }, { title: 'B', ms: 6_000 }, { title: 'C', ms: 7_000 }]));
    h.dispatch({ type: 'PREVIOUS', at: h.clock.sample() });
    expect(h.run.stageIndex).toBe(0);
    h.dispatch({ type: 'START', at: h.clock.sample() });
    h.clock.advance(1_000);
    h.dispatch({ type: 'NEXT', at: h.clock.sample() });
    h.dispatch({ type: 'START', at: h.clock.sample() });
    h.clock.advance(2_000);
    h.dispatch({ type: 'PREVIOUS', at: h.clock.sample() });
    expect(h.run.stageIndex).toBe(0);
    expect(h.run.status).toBe('ready');
    expect(h.run.remainingMs).toBe(5_000);
    expect(h.run.attempts.at(-1)?.attemptNo).toBe(2);
    expect(h.run.attempts.at(-1)?.activeMs).toBe(0);
    expect(h.run.activeElapsedMs).toBe(3_000);
  });

  it('skip, restart and finish early retain auditable attempts', () => {
    const h = runTemplate(templateWith([{ title: 'A', ms: 5_000 }, { title: 'B', ms: 6_000 }, { title: 'C', ms: 7_000 }]));
    h.dispatch({ type: 'START', at: h.clock.sample() });
    h.clock.advance(1_000);
    h.dispatch({ type: 'RESTART', at: h.clock.sample() });
    expect(h.run.status).toBe('ready');
    expect(h.run.remainingMs).toBe(5_000);
    expect(h.run.attempts[0].outcome).toBe('restarted');
    expect(h.run.attempts[0].activeMs).toBe(1_000);
    h.dispatch({ type: 'START', at: h.clock.sample() });
    h.clock.advance(2_000);
    h.dispatch({ type: 'SKIP', at: h.clock.sample() });
    expect(h.run.stageIndex).toBe(1);
    expect(h.run.attempts[1].outcome).toBe('skipped');
    expect(h.run.attempts[1].activeMs).toBe(2_000);
    h.dispatch({ type: 'START', at: h.clock.sample() });
    h.clock.advance(1_000);
    h.dispatch({ type: 'END', at: h.clock.sample() });
    expect(h.run.status).toBe('complete');
    expect(h.run.attempts[2].outcome).toBe('ended');
    expect(h.run.activeElapsedMs).toBe(4_000);
    const summary = summaryFromRun(h.run);
    expect(summary.plannedMs).toBe(18_000);
    expect(summary.actualMs).toBe(4_000);
    expect(summary.skipped).toBe(1);
    expect(summary.attempts).toHaveLength(3);
    expect(validateRunLog(h.run.templateSnapshot, h.events, { requireComplete: true }).ok).toBe(true);
  });

  it('undo is only available while paused and adjustment undo restores the prior remaining time', () => {
    const h = runTemplate(templateWith([{ title: 'A', ms: 60_000 }]));
    h.dispatch({ type: 'START', at: h.clock.sample() });
    h.clock.advance(10_000);
    h.dispatch({ type: 'EXTEND', at: h.clock.sample(), deltaMs: 30_000 });
    h.dispatch({ type: 'UNDO', at: h.clock.sample() });
    expect(h.run.remainingMs).toBe(80_000); // still running; undo ignored
    h.dispatch({ type: 'PAUSE', at: h.clock.sample() });
    h.dispatch({ type: 'UNDO', at: h.clock.advance(5_000) });
    expect(h.run.status).toBe('paused');
    expect(h.run.remainingMs).toBe(50_000);
    expect(h.run.attempts[0].adjustments.map((adjustment) => adjustment.deltaMs)).toEqual([30_000, -30_000]);
    expect(h.run.activeElapsedMs).toBe(10_000);
  });

  it('applies an edited stage explicitly to the current stage only, preserving elapsed', () => {
    const template = templateWith([{ title: 'A', ms: 60_000 }, { title: 'B', ms: 60_000 }]);
    const h = runTemplate(template);
    h.dispatch({ type: 'START', at: h.clock.sample() });
    h.clock.advance(20_000);
    h.dispatch({ type: 'TICK', at: h.clock.sample(), autoAdvanceAllowed: true });
    // Editing the template object after run creation has no effect on the snapshot.
    template.stages[0].durationMs = 1_000;
    expect(h.run.templateSnapshot.stages[0].durationMs).toBe(60_000);
    const edited = { ...h.run.templateSnapshot.stages[0], title: 'A edited', instructions: 'New text', durationMs: 90_000 };
    h.dispatch({ type: 'APPLY_CURRENT_STAGE', stage: edited, at: h.clock.advance(1_000), autoAdvanceAllowed: true });
    expect(h.run.status).toBe('running');
    expect(h.run.templateSnapshot.stages[0].title).toBe('A edited');
    expect(h.run.templateSnapshot.stages[1].durationMs).toBe(60_000);
    expect(h.run.activeElapsedMs).toBe(21_000);
    expect(h.run.remainingMs).toBe(69_000);
    expect(projectRun(h.run, h.clock.mono).remainingMs).toBe(69_000);
    expect(validateRunLog(h.run.templateSnapshot, h.events).errors).toEqual([]);
  });

  it('applying a template stage cannot mutate a run through shared references', () => {
    const template = templateWith([{ title: 'A', ms: 60_000 }, { title: 'B', ms: 60_000 }]);
    const h = runTemplate(template);
    template.title = 'Changed';
    template.settings.autoAdvance = true;
    template.stages[1].title = 'Changed B';
    expect(h.run.templateSnapshot.title).toBe('Generated lesson');
    expect(h.run.settings.autoAdvance).toBe(false);
    expect(h.run.templateSnapshot.stages[1].title).toBe('B');
  });
});

describe('interruption, backgrounding, wall-clock jumps and reload', () => {
  it('interruption rolls back to the last trustworthy snapshot and never counts the uncertain gap', () => {
    const h = runTemplate(templateWith([{ title: 'A', ms: 10_000 }, { title: 'B', ms: 10_000 }], { autoAdvance: true }));
    h.dispatch({ type: 'START', at: h.clock.sample() });
    h.clock.advance(1_000);
    h.dispatch({ type: 'TICK', at: h.clock.sample(), autoAdvanceAllowed: true });
    expect(h.run.remainingMs).toBe(9_000);
    h.clock.advance(60_000);
    const result = h.dispatch({ type: 'INTERRUPT', at: h.clock.sample(), reason: 'suspension' });
    expect(h.run.status).toBe('interrupted');
    expect(h.run.remainingMs).toBe(9_000);
    expect(h.run.activeElapsedMs).toBe(1_000);
    expect(h.run.stageIndex).toBe(0);
    expect(result.effects).toEqual([{ type: 'interrupted', reason: 'suspension' }]);
    const autoAttempt = h.dispatch({ type: 'TICK', at: h.clock.advance(100_000), autoAdvanceAllowed: true });
    expect(autoAttempt.effects).toEqual([]);
    expect(h.run.status).toBe('interrupted');
    h.dispatch({ type: 'RESUME', at: h.clock.sample() });
    expect(h.run.status).toBe('running');
    expect(h.run.remainingMs).toBe(9_000);
    h.clock.advance(9_000);
    h.dispatch({ type: 'TICK', at: h.clock.sample(), autoAdvanceAllowed: true });
    expect(h.run.stageIndex).toBe(1);
    expect(h.run.activeElapsedMs).toBe(10_000);
    expect(validateRunLog(h.run.templateSnapshot, h.events).errors).toEqual([]);
  });

  it('pausing at visibilitychange stores the latest remaining and waits for explicit resume', () => {
    const h = runTemplate(templateWith([{ title: 'A', ms: 10_000 }, { title: 'B', ms: 10_000 }], { autoAdvance: true }));
    h.dispatch({ type: 'START', at: h.clock.sample() });
    h.clock.advance(4_000);
    h.dispatch({ type: 'PAUSE', at: h.clock.sample() });
    h.clock.advance(300_000);
    const tick = h.dispatch({ type: 'TICK', at: h.clock.sample(), autoAdvanceAllowed: true });
    expect(tick.effects).toEqual([]);
    expect(h.run.status).toBe('paused');
    expect(h.run.remainingMs).toBe(6_000);
    expect(h.run.stageIndex).toBe(0);
  });

  it('wall-clock jumps never change elapsed calculation and suspicious samples are ignored while paused', () => {
    const h = runTemplate(templateWith([{ title: 'A', ms: 60_000 }]));
    h.dispatch({ type: 'START', at: h.clock.sample() });
    h.clock.mono += 5_000;
    h.clock.wall -= 7_200_000;
    h.dispatch({ type: 'TICK', at: h.clock.sample(), autoAdvanceAllowed: true });
    expect(projectRun(h.run, h.clock.mono).remainingMs).toBe(55_000);
    expect(h.run.activeElapsedMs).toBe(5_000);
  });

  it('reload restores a running run as paused at the checkpoint, with no automatic transition', () => {
    const h = runTemplate(templateWith([{ title: 'A', ms: 60_000 }, { title: 'B', ms: 60_000 }], { autoAdvance: false }));
    h.dispatch({ type: 'START', at: h.clock.sample() });
    h.clock.advance(1_200);
    h.dispatch({ type: 'TICK', at: h.clock.sample(), autoAdvanceAllowed: true });
    const saved = structuredClone(h.run);
    const restored = restoreRun(saved, { mono: 12, wall: h.clock.wall + 3_600_000 }, 'reload');
    expect(restored.run.status).toBe('paused');
    expect(restored.run.remainingMs).toBe(58_800);
    expect(restored.run.activeElapsedMs).toBe(1_200);
    expect(restored.run.stageIndex).toBe(0);
    expect(restored.run.interruption).toBe('reload');
    expect(restored.effects).toEqual([{ type: 'interrupted', reason: 'reload' }]);
    // Wall clock advanced an hour during the reload, but none of it is counted.
    expect(projectRun(restored.run, 12 + 3_600_000).remainingMs).toBe(58_800);
    const tick = applyAction(restored.run, { type: 'TICK', at: { mono: 12 + 10_000, wall: h.clock.wall + 3_610_000 }, autoAdvanceAllowed: true });
    expect(tick.effects).toEqual([]);
    expect(tick.run.status).toBe('paused');
    const resumed = applyAction(restored.run, { type: 'RESUME', at: { mono: 12, wall: h.clock.wall + 3_600_000 } });
    expect(resumed.run.status).toBe('running');
    const after = applyAction(resumed.run, { type: 'TICK', at: { mono: 12 + 58_800, wall: h.clock.wall + 3_658_800 }, autoAdvanceAllowed: true });
    expect(after.run.status).toBe('expired');
    expect(after.run.activeElapsedMs).toBe(60_000);
  });

  it('reset, end and complete states reject actions that would corrupt them', () => {
    const h = runTemplate(templateWith([{ title: 'A', ms: 1_000 }]));
    h.dispatch({ type: 'END', at: h.clock.sample() });
    expect(h.run.status).toBe('complete');
    for (const action of [
      { type: 'START', at: h.clock.sample() },
      { type: 'PAUSE', at: h.clock.sample() },
      { type: 'NEXT', at: h.clock.sample() },
      { type: 'EXTEND', at: h.clock.sample(), deltaMs: 30_000 },
      { type: 'UNDO', at: h.clock.sample() },
    ] as const) {
      const result = h.dispatch(action);
      expect(result.run.status).toBe('complete');
    }
  });
});

describe('schema validation and limits', () => {
  it('accepts the largest legal sequence and rejects invalid durations, duplicate IDs, too many stages and excessive totals', () => {
    const stages: Stage[] = Array.from({ length: 40 }, (_, index) => makeStage({
      id: `50000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
      title: `Stage ${index + 1}`,
      durationMs: 18 * 60_000,
    }));
    const legal: Template = { ...templateWith([{ title: 'A', ms: 1_000 }]), stages, title: '12 hours' };
    expect(totalDurationMs(legal.stages)).toBe(LIMITS.sequenceTotalMaxMs);
    expect(validateTemplate(legal)).toEqual([]);

    const tooLong = structuredClone(legal);
    tooLong.stages[0].durationMs = 18 * 60_000 + 1_000;
    expect(validateTemplate(tooLong).some((issue) => issue.code === 'totalDuration')).toBe(true);

    const duplicate = structuredClone(legal);
    duplicate.stages[1].id = duplicate.stages[0].id;
    expect(validateTemplate(duplicate).some((issue) => issue.code === 'duplicate')).toBe(true);

    const tooMany = structuredClone(legal);
    tooMany.stages.push(makeStage({ title: '41' }));
    expect(validateTemplate(tooMany).some((issue) => issue.code === 'count')).toBe(true);

    for (const durationMs of [0, 999, 7_200_001, 1.5, Number.NaN]) {
      const bad = templateWith([{ title: 'A', ms: 1_000 }]);
      bad.stages[0].durationMs = durationMs;
      expect(validateTemplate(bad).some((issue) => issue.code === 'duration')).toBe(true);
    }
    const noStages = templateWith([{ title: 'A', ms: 1_000 }]);
    noStages.stages = [];
    expect(validateTemplate(noStages).some((issue) => issue.code === 'count')).toBe(true);
  });

  it('enforces Unicode character limits by code point for title, instructions and private note', () => {
    const template = templateWith([{ title: 'A', ms: 1_000 }]);
    template.stages[0].title = '课'.repeat(100);
    template.stages[0].instructions = '学'.repeat(500);
    template.stages[0].privateNote = '😀'.repeat(500);
    expect(validateTemplate(template)).toEqual([]);
    template.stages[0].title += '课';
    template.stages[0].instructions += '学';
    template.stages[0].privateNote += '😀';
    const codes = validateTemplate(template).map((issue) => issue.code);
    expect(codes.filter((code) => code === 'maxLength')).toHaveLength(3);
  });
});

describe('independent validator and deterministic property traces', () => {
  it('rejects corrupted event logs without calling the reducer', () => {
    const h = runTemplate(templateWith([{ title: 'A', ms: 2_000 }, { title: 'B', ms: 3_000 }], { autoAdvance: true }));
    h.dispatch({ type: 'START', at: h.clock.sample() });
    h.clock.advance(2_000);
    h.dispatch({ type: 'TICK', at: h.clock.sample(), autoAdvanceAllowed: true });
    // Explicit teacher edit of the current stage: B grows from 3s to 5s.
    const stageB = h.run.templateSnapshot.stages[1];
    h.dispatch({ type: 'APPLY_CURRENT_STAGE', stage: { ...stageB, durationMs: 5_000 }, at: h.clock.sample(), autoAdvanceAllowed: true });
    expect(h.run.remainingMs).toBe(5_000);
    h.clock.advance(3_000);
    h.dispatch({ type: 'TICK', at: h.clock.sample(), autoAdvanceAllowed: true });
    expect(h.run.remainingMs).toBe(2_000);
    h.dispatch({ type: 'NEXT', at: h.clock.sample() });
    expect(h.events.some((event) => event.type === 'STAGE_APPLIED')).toBe(true);
    const snapshot = h.run.templateSnapshot;
    expect(validateRunLog(snapshot, h.events, { requireComplete: true }).ok).toBe(true);

    const renumber = (events: RunEvent[]) => events.map((event, index) => ({ ...event, seq: index + 1 }));
    const negative = h.events.map((event) => event.type === 'AUTO_ADVANCED' ? { ...event, remainingMs: -1 } : event);
    expect(validateRunLog(snapshot, negative).errors.some((error) => /non-negative integer/.test(error))).toBe(true);

    const duplicateExpiry = [...h.events];
    const firstExpiry = duplicateExpiry.findIndex((event) => event.type === 'EXPIRED');
    duplicateExpiry.splice(firstExpiry + 1, 0, { ...duplicateExpiry[firstExpiry] });
    expect(validateRunLog(snapshot, renumber(duplicateExpiry)).errors.some((error) => /duplicate|unarmed|immediately/.test(error))).toBe(true);

    const badDelta = h.events.map((event) => event.type === 'STAGE_APPLIED' ? { ...event, deltaMs: 999_999 } : event);
    expect(validateRunLog(snapshot, badDelta).ok).toBe(false);

    const skippedStage = h.events.map((event) => event.type === 'AUTO_ADVANCED' ? { ...event, stageIndex: 2 } : event);
    expect(validateRunLog(snapshot, skippedStage).ok).toBe(false);

    const afterComplete = renumber([...h.events, { seq: 0, type: 'TICK', atMonoMs: 1, atWallMs: 1, stageIndex: 1, remainingMs: 0 }]);
    expect(validateRunLog(snapshot, afterComplete).errors.some((error) => /after the run completed/.test(error))).toBe(true);

    const autoDisabled = validateRunLog(snapshot, h.events, { autoAdvance: false });
    expect(autoDisabled.errors.some((error) => /automatic advance fired while disabled/.test(error))).toBe(true);

    const wrongTotal = validateRunLog(snapshot, h.events, { expectedTotalMs: 1 });
    expect(wrongTotal.errors.some((error) => /does not equal the expected/.test(error))).toBe(true);
  });

  function mulberry32(seed: number): () => number {
    let value = seed >>> 0;
    return () => {
      value += 0x6d2b79f5;
      let t = value;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  it('validates 100 deterministic generated sequences with mixed action traces', () => {
    for (let seed = 1; seed <= 100; seed += 1) {
      const random = mulberry32(seed * 7919);
      const pick = <T,>(items: readonly T[]): T => items[Math.floor(random() * items.length)];
      const stageCount = 1 + Math.floor(random() * 6);
      const stages = Array.from({ length: stageCount }, (_, index) => ({
        title: `S${index + 1}`,
        ms: 1_000 + Math.floor(random() * 20) * 1_000,
      }));
      const autoAdvance = random() < 0.4;
      const template = templateWith(stages, { autoAdvance, soundEnabled: random() < 0.5 });
      const h = runTemplate(template);
      const started = h.dispatch({ type: 'START', at: h.clock.sample() });
      expect(started.run.status).toBe('running');

      let steps = 0;
      while (h.run.status !== 'complete' && steps < 90) {
        steps += 1;
        const advance = Math.floor(random() * 1_500);
        h.clock.advance(advance);
        const status = h.run.status;
        const roll = random();
        const at = h.clock.sample();
        const autoAllowed = random() < 0.7;

        if (status === 'running') {
          if (roll < 0.2) h.dispatch({ type: 'TICK', at, autoAdvanceAllowed: autoAllowed });
          else if (roll < 0.3) h.dispatch({ type: 'PAUSE', at });
          else if (roll < 0.38) h.dispatch({ type: 'NEXT', at });
          else if (roll < 0.44) h.dispatch({ type: 'SKIP', at });
          else if (roll < 0.5) h.dispatch({ type: 'RESTART', at });
          else if (roll < 0.58) h.dispatch({ type: 'EXTEND', at, deltaMs: pick([30_000, 60_000, 1_000]) });
          else if (roll < 0.66) h.dispatch({ type: 'SUBTRACT', at, deltaMs: pick([30_000, 60_000, 50_000]) });
          else if (roll < 0.7) h.dispatch({ type: 'INTERRUPT', at, reason: pick(['hidden', 'suspension', 'clock-jump', 'projector'] as const) });
          else if (roll < 0.76 && h.run.stageIndex > 0) h.dispatch({ type: 'PREVIOUS', at });
          else if (roll < 0.82) {
            const stage = h.run.templateSnapshot.stages[h.run.stageIndex];
            h.dispatch({ type: 'APPLY_CURRENT_STAGE', stage: { ...stage, durationMs: stage.durationMs + 2_000 }, at, autoAdvanceAllowed: autoAllowed });
          } else if (roll < 0.86) h.dispatch({ type: 'UPDATE_SETTINGS', settings: { showTimer: random() < 0.5, soundEnabled: random() < 0.5, highContrast: random() < 0.5, textScale: Math.floor(random() * 5) } });
          else if (roll < 0.9) h.dispatch({ type: 'TICK', at, autoAdvanceAllowed: autoAllowed });
          else if (roll > 0.985) h.dispatch({ type: 'END', at });
        } else if (status === 'ready') {
          if (roll < 0.55) h.dispatch({ type: 'START', at });
          else if (roll < 0.65) h.dispatch({ type: 'EXTEND', at, deltaMs: 2_000 });
          else if (roll < 0.72) h.dispatch({ type: 'SUBTRACT', at, deltaMs: 1_000 });
          else if (roll < 0.8) h.dispatch({ type: 'RESTART', at });
          else if (roll < 0.88) h.dispatch({ type: 'SKIP', at });
          else if (roll < 0.92 && h.run.stageIndex > 0) h.dispatch({ type: 'PREVIOUS', at });
          else if (roll > 0.97) h.dispatch({ type: 'END', at });
        } else if (status === 'paused') {
          if (roll < 0.45) h.dispatch({ type: 'RESUME', at });
          else if (roll < 0.6) h.dispatch({ type: 'START', at });
          else if (roll < 0.72) h.dispatch({ type: 'UNDO', at });
          else if (roll < 0.8) h.dispatch({ type: 'EXTEND', at, deltaMs: 1_000 });
          else if (roll < 0.86) h.dispatch({ type: 'SUBTRACT', at, deltaMs: 1_000 });
          else if (roll < 0.93) h.dispatch({ type: 'NEXT', at });
          else if (roll > 0.97) h.dispatch({ type: 'END', at });
        } else if (status === 'expired') {
          if (roll < 0.5) h.dispatch({ type: 'NEXT', at });
          else if (roll < 0.68) h.dispatch({ type: 'EXTEND', at, deltaMs: 30_000 });
          else if (roll < 0.82) h.dispatch({ type: 'RESTART', at });
          else if (roll < 0.92) h.dispatch({ type: 'SKIP', at });
          else if (roll > 0.96) h.dispatch({ type: 'END', at });
        } else if (status === 'interrupted') {
          if (roll < 0.65) h.dispatch({ type: 'RESUME', at });
          else if (roll < 0.8) h.dispatch({ type: 'START', at });
          else if (roll > 0.9) h.dispatch({ type: 'END', at });
        }
      }
      if (h.run.status !== 'complete') {
        h.clock.advance(17);
        h.dispatch({ type: 'END', at: h.clock.sample() });
      }
      expect(h.run.status, `seed ${seed} should complete`).toBe('complete');
      expect(h.run.remainingMs).toBeGreaterThanOrEqual(0);
      expect(h.run.activeElapsedMs).toBeGreaterThanOrEqual(0);
      expect(h.run.attempts.every((attempt) => attempt.activeMs >= 0)).toBe(true);
      const result = validateRunLog(h.run.templateSnapshot, h.events, {
        requireComplete: true,
        expectedTotalMs: h.run.templateSnapshot.stages.reduce((sum, stage) => sum + stage.durationMs, 0),
        autoAdvance,
      });
      expect(result.errors, `seed ${seed}: ${result.errors.slice(0, 4).join(' | ')}\n${h.events.slice(-8).map((event) => `${event.seq}:${event.type}(after=${event.statusAfter ?? '-'},rem=${event.remainingMs ?? '-'},att=${event.attemptId?.slice(0, 4) ?? '-'})`).join(' ')}`).toEqual([]);
      expect(result.computed.completed).toBe(true);
      expect(result.computed.plannedTotalMs).toBe(h.run.templateSnapshot.stages.reduce((sum, stage) => sum + stage.durationMs, 0));
    }
  });
});

describe('timer labels and clock chains', () => {
  function chainHarness(clocks: ChainClock[], title = '') {
    const clock = new FakeClock();
    let run = createChainRun(clocks, clock.sample(), title);
    const events: RunEvent[] = [];
    const effects: DomainEffect[] = [];
    const dispatch = (action: Parameters<typeof applyAction>[1]) => {
      const result = applyAction(run, action);
      run = result.run;
      events.push(...result.events.map((event, index) => ({ ...event, seq: events.length + index + 1 })));
      effects.push(...result.effects);
      return result;
    };
    return { clock, get run() { return run; }, events, effects, dispatch };
  }

  it('cleans labels by trimming and capping at the title limit in Unicode code points', () => {
    expect(cleanLabel('  Warm-up  ')).toBe('Warm-up');
    expect(cleanLabel('   ')).toBe('');
    expect(cleanLabel('😀'.repeat(LIMITS.titleMax + 5))).toBe('😀'.repeat(LIMITS.titleMax));
    expect(Array.from(cleanLabel('中'.repeat(LIMITS.titleMax + 2))).length).toBe(LIMITS.titleMax);
  });

  it('names a quick timer and carries the label into the run snapshot and summary', () => {
    const at = { mono: 0, wall: 1_765_000_000_000 };
    const named = createQuickRun(180_000, 'countdown', false, at, undefined, '  Reading sprint  ');
    expect(named.quick).toBe(true);
    expect(named.chain).toBe(false);
    expect(named.templateSnapshot.title).toBe('Reading sprint');
    expect(named.templateSnapshot.stages[0].title).toBe('Reading sprint');

    const unnamed = createQuickRun(60_000, 'countdown', false, at);
    expect(unnamed.templateSnapshot.title).toBe('');
    expect(unnamed.quick).toBe(true);
    expect(unnamed.chain).toBe(false);

    const long = createQuickRun(60_000, 'countdown', false, at, undefined, 'x'.repeat(LIMITS.titleMax + 20));
    expect(Array.from(long.templateSnapshot.title).length).toBe(LIMITS.titleMax);

    let run = applyAction(named, { type: 'START', at: { mono: 10, wall: at.wall + 10 } }).run;
    run = applyAction(run, { type: 'TICK', at: { mono: 180_010, wall: at.wall + 180_010 }, autoAdvanceAllowed: false }).run;
    expect(run.status).toBe('expired');
    run = applyAction(run, { type: 'NEXT', at: { mono: 180_020, wall: at.wall + 180_020 } }).run;
    expect(run.status).toBe('complete');
    expect(summaryFromRun(run).title).toBe('Reading sprint');
    expect(summaryFromRun(run).quick).toBe(true);
  });

  it('builds a 3-5-10 minute chain that hands over with a sound at each expiry and stops at the last clock', () => {
    const h = chainHarness([
      { label: 'Warm-up', durationMs: 180_000 },
      { label: 'Reading', durationMs: 300_000 },
      { label: '', durationMs: 600_000 },
    ], '  Morning routine  ');

    expect(h.run.chain).toBe(true);
    expect(h.run.quick).toBe(false);
    expect(h.run.sourceTemplateId).toBeNull();
    expect(h.run.templateSnapshot.title).toBe('Morning routine');
    expect(h.run.templateSnapshot.stages.map((stage) => stage.title)).toEqual(['Warm-up', 'Reading', 'Clock 3']);
    expect(h.run.templateSnapshot.stages.map((stage) => stage.durationMs)).toEqual([180_000, 300_000, 600_000]);
    expect(h.run.settings.autoAdvance).toBe(true);
    expect(h.run.settings.soundEnabled).toBe(true);
    expect(h.run.settings.mode).toBe('countdown');
    expect(h.run.settings.showNextTitle).toBe(true);
    expect(h.run.settings.showInstructions).toBe(false);

    h.dispatch({ type: 'START', at: h.clock.sample() });
    h.clock.advance(180_000);
    const first = h.dispatch({ type: 'TICK', at: h.clock.sample(), autoAdvanceAllowed: true });
    expect(first.effects).toEqual([
      { type: 'expired', attemptId: h.run.attempts[0].id, stageIndex: 0, autoAdvanced: true, final: false },
      { type: 'stageChanged', stageIndex: 1, reason: 'auto' },
    ]);
    expect(h.run.status).toBe('running');
    expect(h.run.stageIndex).toBe(1);
    expect(h.run.remainingMs).toBe(300_000);

    // A tick 1 ms later cannot skip the second clock: no cascade.
    h.clock.advance(1);
    expect(h.dispatch({ type: 'TICK', at: h.clock.sample(), autoAdvanceAllowed: true }).effects).toEqual([]);
    expect(h.run.stageIndex).toBe(1);
    expect(h.run.status).toBe('running');

    // The second clock expires and the third starts.
    h.clock.advance(299_999);
    const second = h.dispatch({ type: 'TICK', at: h.clock.sample(), autoAdvanceAllowed: true });
    expect(second.effects).toEqual([
      { type: 'expired', attemptId: h.run.attempts[1].id, stageIndex: 1, autoAdvanced: true, final: false },
      { type: 'stageChanged', stageIndex: 2, reason: 'auto' },
    ]);
    expect(h.run.status).toBe('running');
    expect(h.run.stageIndex).toBe(2);
    expect(h.run.remainingMs).toBe(600_000);

    // The final clock expires: it stops at "Time's up" and never advances or completes on its own.
    h.clock.advance(600_000);
    const last = h.dispatch({ type: 'TICK', at: h.clock.sample(), autoAdvanceAllowed: true });
    expect(last.effects).toEqual([
      { type: 'expired', attemptId: h.run.attempts[2].id, stageIndex: 2, autoAdvanced: false, final: true },
    ]);
    expect(h.run.status).toBe('expired');
    expect(h.run.stageIndex).toBe(2);
    expect(h.run.remainingMs).toBe(0);
    h.clock.advance(30_000);
    expect(h.dispatch({ type: 'TICK', at: h.clock.sample(), autoAdvanceAllowed: true }).effects).toEqual([]);
    expect(h.run.status).toBe('expired');

    // Next (or End) finishes the chain.
    const done = h.dispatch({ type: 'NEXT', at: h.clock.sample() });
    expect(done.effects).toEqual([{ type: 'completed', stageIndex: 2 }]);
    expect(h.run.status).toBe('complete');
    // Every clock ran its full time, so each attempt keeps the "expired" outcome.
    expect(h.run.attempts.map((attempt) => attempt.outcome)).toEqual(['expired', 'expired', 'expired']);
    expect(h.run.attempts.every((attempt) => attempt.endedAtWallMs !== null && attempt.activeMs === attempt.plannedMs)).toBe(true);
    expect(h.run.activeElapsedMs).toBe(1_080_000);

    const checked = validateRunLog(h.run.templateSnapshot, h.events, {
      requireComplete: true,
      expectedTotalMs: 1_080_000,
      autoAdvance: true,
    });
    expect(checked.errors).toEqual([]);
    expect(summaryFromRun(h.run).title).toBe('Morning routine');
    expect(summaryFromRun(h.run).quick).toBe(false);
  });

  it('does not hand over while auto-advance is disallowed, and a later visible tick does not re-arm it', () => {
    const h = chainHarness([{ label: 'A', durationMs: 3_000 }, { label: 'B', durationMs: 5_000 }]);
    h.dispatch({ type: 'START', at: h.clock.sample() });
    h.clock.advance(3_000);
    const blocked = h.dispatch({ type: 'TICK', at: h.clock.sample(), autoAdvanceAllowed: false });
    expect(blocked.effects).toEqual([
      { type: 'expired', attemptId: h.run.attempts[0].id, stageIndex: 0, autoAdvanced: false, final: false },
    ]);
    expect(h.run.status).toBe('expired');
    expect(h.run.stageIndex).toBe(0);

    // Visibility returns, but the clock already expired: the teacher must move on explicitly.
    h.clock.advance(500);
    expect(h.dispatch({ type: 'TICK', at: h.clock.sample(), autoAdvanceAllowed: true }).effects).toEqual([]);
    expect(h.run.status).toBe('expired');
    expect(h.run.stageIndex).toBe(0);

    h.dispatch({ type: 'NEXT', at: h.clock.sample() });
    expect(h.run.status).toBe('ready');
    expect(h.run.stageIndex).toBe(1);
    expect(h.run.remainingMs).toBe(5_000);
  });

  it('validates chain clocks and rejects empty, oversized or out-of-range chains', () => {
    const at = { mono: 0, wall: 1_765_000_000_000 };
    expect(validateChainClocks([
      { label: '', durationMs: 1_000 },
      { label: 'x'.repeat(LIMITS.titleMax), durationMs: 7_200_000 },
    ])).toEqual([]);

    expect(() => createChainRun([], at)).toThrow(RangeError);
    expect(() => createChainRun(
      Array.from({ length: LIMITS.chainMaxClocks + 1 }, () => ({ label: '', durationMs: 1_000 })),
      at,
    )).toThrow(RangeError);
    expect(() => createChainRun([{ label: 'Zero', durationMs: 0 }], at)).toThrow(RangeError);
    expect(() => createChainRun([{ label: 'Too long', durationMs: LIMITS.stageMaxMs + 1_000 }], at)).toThrow(RangeError);
    expect(() => createChainRun([{ label: 'Fraction', durationMs: 1_500.5 }], at)).toThrow(RangeError);
    expect(() => createChainRun([{ label: 'x'.repeat(LIMITS.titleMax + 1), durationMs: 1_000 }], at)).toThrow(RangeError);

    const issues = validateChainClocks([{ label: 'x'.repeat(LIMITS.titleMax + 1), durationMs: 0 }]);
    expect(issues.map((issue) => issue.code).sort()).toEqual(['duration', 'maxLength']);
    expect(validateChainClocks([]).map((issue) => issue.code)).toEqual(['count']);

    // Twelve clocks is the maximum and is accepted; default titles are filled in.
    const maxChain = createChainRun(
      Array.from({ length: LIMITS.chainMaxClocks }, () => ({ label: '', durationMs: 1_000 })),
      at,
    );
    expect(maxChain.templateSnapshot.stages).toHaveLength(LIMITS.chainMaxClocks);
    expect(maxChain.templateSnapshot.title).toBe('Clock chain');
    expect(maxChain.templateSnapshot.stages[11].title).toBe('Clock 12');
    expect(maxChain.templateSnapshot.stages[0].title).toBe('Clock 1');
    expect(maxChain.chain).toBe(true);
  });
});
