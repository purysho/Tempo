import { DEFAULT_SETTINGS, makeStage, snapshotOf } from './template';
import type { Stage, StageKind, Template } from './types';

export type SupportedLocale = 'en-GB' | 'zh-Hans';

export const ORAL_TEMPLATE_ID = '10000000-0000-4000-8000-000000000001';
export const REVISION_TEMPLATE_ID = '10000000-0000-4000-8000-000000000002';

export const DEMO_IDS = [ORAL_TEMPLATE_ID, REVISION_TEMPLATE_ID] as const;

const DEMO_TIMESTAMP = Date.UTC(2026, 11, 1, 9, 0, 0);

interface DemoStageText {
  title: string;
  instructions: string;
  privateNote?: string;
  kind: StageKind;
  durationMs: number;
}

interface DemoText {
  oralTitle: string;
  revisionTitle: string;
  oral: DemoStageText[];
  revision: DemoStageText[];
}

const COPY: Record<SupportedLocale, DemoText> = {
  'en-GB': {
    oralTitle: 'Oral English · 40-minute lesson',
    revisionTitle: 'Revision · 15-minute session',
    oral: [
      { title: 'Warm-up', instructions: 'Answer in a full sentence.', privateNote: 'Model one answer, then invite two volunteers.', kind: 'warmup', durationMs: 300_000 },
      { title: 'Vocabulary', instructions: 'Listen and repeat.', privateNote: 'Keep a steady rhythm; revisit two tricky words.', kind: 'instruction', durationMs: 420_000 },
      { title: 'Pair speaking', instructions: 'Ask and answer.', privateNote: 'Partners take turns; swap roles halfway through.', kind: 'pair', durationMs: 480_000 },
      { title: 'Class challenge', instructions: 'Explain your answer.', privateNote: 'Ask one pair to explain their reasoning to the class.', kind: 'group', durationMs: 600_000 },
      { title: 'Review', instructions: 'Recall three words.', privateNote: 'Choose three learners to share one word each.', kind: 'review', durationMs: 420_000 },
      { title: 'Exit question', instructions: 'Say one thing you learnt.', privateNote: 'Listen for a complete sentence as learners leave.', kind: 'review', durationMs: 180_000 },
    ],
    revision: [
      { title: 'Recall', instructions: 'Say three words from last lesson.', kind: 'warmup', durationMs: 180_000 },
      { title: 'Practice', instructions: 'Complete the practice task.', kind: 'individual', durationMs: 300_000 },
      { title: 'Challenge', instructions: 'Explain your answer to a partner.', kind: 'pair', durationMs: 300_000 },
      { title: 'Reflection', instructions: 'Share one thing you will remember.', kind: 'review', durationMs: 120_000 },
    ],
  },
  'zh-Hans': {
    oralTitle: '英语口语 · 40分钟课程',
    revisionTitle: '复习 · 15分钟课堂',
    oral: [
      { title: '热身', instructions: '用完整句子回答。', privateNote: '先示范一个答案，再请两位同学发言。', kind: 'warmup', durationMs: 300_000 },
      { title: '词汇', instructions: '听并跟读。', privateNote: '保持稳定节奏，重点复习两个难词。', kind: 'instruction', durationMs: 420_000 },
      { title: '双人对话', instructions: '互相提问并回答。', privateNote: '两人轮流；进行到一半时交换角色。', kind: 'pair', durationMs: 480_000 },
      { title: '全班挑战', instructions: '解释你的答案。', privateNote: '请一组同学向全班说明思路。', kind: 'group', durationMs: 600_000 },
      { title: '回顾', instructions: '回忆三个单词。', privateNote: '请三位同学各分享一个单词。', kind: 'review', durationMs: 420_000 },
      { title: '离堂一问', instructions: '说出一件你学到的内容。', privateNote: '留意学生离开时是否使用完整句子。', kind: 'review', durationMs: 180_000 },
    ],
    revision: [
      { title: '回顾', instructions: '说出上节课的三个单词。', kind: 'warmup', durationMs: 180_000 },
      { title: '练习', instructions: '完成练习任务。', kind: 'individual', durationMs: 300_000 },
      { title: '挑战', instructions: '向同伴解释你的答案。', kind: 'pair', durationMs: 300_000 },
      { title: '反思', instructions: '分享一件你要记住的内容。', kind: 'review', durationMs: 120_000 },
    ],
  },
};

function stageId(index: number): string {
  return `20000000-0000-4000-8000-${String(index).padStart(12, '0')}`;
}

function buildStages(texts: DemoStageText[], offset: number): Stage[] {
  return texts.map((text, index) =>
    makeStage({
      id: stageId(offset + index + 1),
      title: text.title,
      instructions: text.instructions,
      privateNote: text.privateNote ?? '',
      kind: text.kind,
      durationMs: text.durationMs,
    }),
  );
}

/** Returns fresh, fully editable copies of the two original Tempo demo lessons. */
export function getDemoTemplates(locale: SupportedLocale): Template[] {
  const text = COPY[locale] ?? COPY['en-GB'];
  return [
    {
      id: ORAL_TEMPLATE_ID,
      title: text.oralTitle,
      stages: buildStages(text.oral, 0),
      settings: { ...DEFAULT_SETTINGS, soundEnabled: false, autoAdvance: false },
      builtin: true,
      demoKey: 'oralEnglish40',
      createdAt: DEMO_TIMESTAMP,
      updatedAt: DEMO_TIMESTAMP,
    },
    {
      id: REVISION_TEMPLATE_ID,
      title: text.revisionTitle,
      stages: buildStages(text.revision, 10),
      settings: { ...DEFAULT_SETTINGS, soundEnabled: false, autoAdvance: false },
      builtin: true,
      demoKey: 'revision15',
      createdAt: DEMO_TIMESTAMP,
      updatedAt: DEMO_TIMESTAMP,
    },
  ];
}

export function getDemoSnapshot(template: Template): Template {
  return { ...template, stages: structuredClone(template.stages), settings: structuredClone(template.settings) };
}

export { snapshotOf };
