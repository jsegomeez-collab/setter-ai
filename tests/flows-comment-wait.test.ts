import { describe, expect, it, vi } from 'vitest';
import { planComment, planCommentDm } from '../src/flows/engine.js';
import { commentDm, validateFlow, type Flow } from '../src/flows/types.js';
import type { InstagramClient } from '../src/meta/client.js';
import type { InstagramEvent } from '../src/meta/parse.js';
import { processWebhook } from '../src/process.js';
import { Scheduler, type JobPayload } from '../src/scheduler.js';
import { Sender } from '../src/sender.js';
import { ACCOUNT_ID, STRANGER_ID, TEST_MEDIA_ID, commentPayload, createMemoryStore, followFlow } from './helpers.js';

/** Fase 9: una "Esperar" delante del DM al comentario (p. ej. 1 minuto). */

const WAIT = { id: 'wait', type: 'delay', seconds: 60, next: 'start' } as const;
const waitFlow = (overrides: Partial<Flow> = {}): Flow => {
  const base = followFlow();
  return { ...base, startNodeId: 'wait', nodes: [WAIT, ...base.nodes], ...overrides };
};
const errorsOf = (input: unknown): string => {
  const result = validateFlow(input);
  return result.ok ? '' : result.errors.join(' ');
};

type CommentEvent = Extract<InstagramEvent, { kind: 'comment' }>;
const comment: CommentEvent = {
  kind: 'comment',
  accountId: ACCOUNT_ID,
  commentId: 'c-1',
  text: 'info',
  fromId: STRANGER_ID,
  fromUsername: 'cuenta_prueba',
  mediaId: TEST_MEDIA_ID,
  parentId: null,
};

describe('commentDm: cuál es el DM al comentario', () => {
  it('el primer paso si es un mensaje; el siguiente de una "Esperar" inicial si lleva a un mensaje', () => {
    expect(commentDm(followFlow())).toMatchObject({ dm: { id: 'start' } });
    expect(commentDm(followFlow())?.wait).toBeUndefined();
    expect(commentDm(waitFlow())).toMatchObject({ wait: { id: 'wait', seconds: 60 }, dm: { id: 'start' } });
  });

  it('null si el inicio es otra cosa o la espera no lleva a un mensaje', () => {
    expect(commentDm(followFlow({ startNodeId: 'gate' }))).toBeNull();
    expect(commentDm(waitFlow({ nodes: [{ ...WAIT, next: 'gate' }, ...followFlow().nodes] }))).toBeNull();
  });
});

describe('validación de un flujo por comentario con espera', () => {
  it('acepta "Esperar 1 min" → mensaje como inicio', () => {
    expect(validateFlow(waitFlow()).ok).toBe(true);
  });

  it('rechaza una espera que lleva a algo que no es un mensaje', () => {
    expect(errorsOf(waitFlow({ nodes: [{ ...WAIT, next: 'gate' }, ...followFlow().nodes] }))).toContain('primer paso');
  });

  it('el mensaje tras la espera sigue las reglas del DM al comentario (sin respuestas rápidas, nada se envía solo)', () => {
    const [start, ...rest] = followFlow().nodes;
    const withQuick = { ...start, buttons: [], quickReplies: [{ title: 'Sí', next: 'gate' }] };
    expect(errorsOf(waitFlow({ nodes: [WAIT, withQuick as Flow['nodes'][number], ...rest] }))).toContain('respuestas rápidas');
    const autoSend = { ...start, next: 'resource' };
    expect(errorsOf(waitFlow({ nodes: [WAIT, autoSend as Flow['nodes'][number], ...rest] }))).toContain('Meta solo deja');
  });

  it('rechaza un bucle entre el DM y la espera', () => {
    const [start, ...rest] = followFlow().nodes;
    expect(errorsOf(waitFlow({ nodes: [WAIT, { ...start, next: 'wait' } as Flow['nodes'][number], ...rest] }))).toContain('Bucle');
  });
});

describe('planComment con espera', () => {
  it('programa la espera con el id del comentario, en vez de mandar el DM ya', () => {
    const plan = planComment([waitFlow()], comment, () => 0);
    expect(plan.actions).toEqual([
      { type: 'schedule', dedupKey: 'wait:c-1', recipientId: STRANGER_ID, flowId: 'flow1', nodeId: 'start', delaySeconds: 60, depth: 1, commentId: 'c-1' },
    ]);
    expect(plan.onceKey).toBe(`once:flow1:${STRANGER_ID}:${TEST_MEDIA_ID}`);
    expect(plan.note).toContain('60 s');
  });

  it('planCommentDm da lo mismo que un flujo sin espera: DM + respuesta pública si sale bien', () => {
    const flow = followFlow({ publicReplies: ['A'] });
    const dm = commentDm(flow)?.dm;
    if (!dm) throw new Error('sin DM');
    expect(planCommentDm(flow, dm, 'c-1', STRANGER_ID, () => 0)).toEqual(planComment([flow], comment, () => 0).actions);
  });
});

function setup(flow: Flow) {
  const store = createMemoryStore();
  store.flows.set(flow.id, flow);
  const client = {
    replyToComment: vi.fn().mockResolvedValue({ id: 'r1' }),
    sendPrivateReply: vi.fn().mockResolvedValue({ recipientId: STRANGER_ID, messageId: 'm1' }),
    sendMessage: vi.fn().mockResolvedValue({ recipientId: STRANGER_ID, messageId: 'm2' }),
  } as unknown as InstagramClient & Record<string, ReturnType<typeof vi.fn>>;
  const schedule = vi.fn().mockResolvedValue(true);
  const sender = new Sender(
    { store, client, limits: { privateReplies: 100, publicReplies: 100, followUps: 100 }, delays: { commentMin: 0, commentMax: 0, followUpMin: 0, followUpMax: 0 }, sleep: async () => undefined, schedule },
    async (id) => store.flows.get(id),
  );
  return { store, client, schedule, sender };
}

describe('de punta a punta (Instagram falso): comentario → espera → DM al comentario', () => {
  it('al comentar no se manda nada y se programa la espera con el comentario', async () => {
    const { client, schedule, sender, store } = setup(waitFlow());
    await processWebhook(commentPayload(), { store, sender });
    await sender.idle();
    expect(client.sendPrivateReply).not.toHaveBeenCalled();
    expect(client.replyToComment).not.toHaveBeenCalled();
    expect(schedule).toHaveBeenCalledWith({ flowId: 'flow1', nodeId: 'start', recipientId: STRANGER_ID, dedupKey: 'wait:c-1', depth: 1, commentId: 'c-1' }, 60);
  });

  it('al vencer, el DM sale como respuesta privada al comentario y luego la respuesta pública', async () => {
    const { client, sender } = setup(waitFlow());
    await sender.continueFlow({ flowId: 'flow1', nodeId: 'start', recipientId: STRANGER_ID, dedupKey: 'wait:c-1', depth: 1, commentId: 'c-1' });
    await sender.idle();
    expect(client.sendPrivateReply).toHaveBeenCalledWith('c-1', expect.anything());
    expect(client.sendMessage).not.toHaveBeenCalled();
    expect(client.replyToComment).toHaveBeenCalledWith('c-1', '¡Te escribí por DM! 📩');
  });

  it('si el flujo se desactivó durante la espera, no sale nada', async () => {
    const { client, sender } = setup(waitFlow({ enabled: false }));
    expect(await sender.continueFlow({ flowId: 'flow1', nodeId: 'start', recipientId: STRANGER_ID, dedupKey: 'wait:c-1', depth: 1, commentId: 'c-1' })).toMatchObject({
      skipped: expect.stringContaining('desactivado'),
    });
    expect(client.sendPrivateReply).not.toHaveBeenCalled();
  });

  it('si el DM ya no es un mensaje (editaron el flujo), no sale nada', async () => {
    const { client, sender } = setup(waitFlow());
    expect(await sender.continueFlow({ flowId: 'flow1', nodeId: 'gate', recipientId: STRANGER_ID, dedupKey: 'wait:c-1', depth: 1, commentId: 'c-1' })).toMatchObject({
      skipped: expect.any(String),
    });
    await sender.idle();
    expect(client.sendPrivateReply).not.toHaveBeenCalled();
  });
});

describe('el programador guarda el comentario de la espera', () => {
  it('lo devuelve al vencer y rechaza un commentId que no es texto', async () => {
    const store = createMemoryStore();
    const onDue = vi.fn().mockResolvedValue({ ok: true });
    const timers: (() => void)[] = [];
    const scheduler = new Scheduler({ store, onDue, setTimer: (fn) => timers.push(fn), clearTimer: () => undefined });
    const payload: JobPayload = { flowId: 'flow1', nodeId: 'start', recipientId: '9', dedupKey: 'wait:c-1', depth: 1, commentId: 'c-1' };
    await scheduler.add(payload, 60);
    await store.scheduleJob('job:malo', new Date(0), { ...payload, dedupKey: 'otra', commentId: 5 });
    await scheduler.start();
    for (const fire of timers.splice(0)) fire();
    await vi.waitFor(() => expect([...store.jobs.values()].every((job) => job.status !== 'running' && job.status !== 'pending')).toBe(true));
    expect(onDue).toHaveBeenCalledTimes(1);
    expect(onDue).toHaveBeenCalledWith(payload);
  });
});
