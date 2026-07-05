// ─── Persistent task history store ───────────────────────────────────────
const fs = require('fs').promises;
const path = require('path');
const { generateId } = require('../utils/helpers');

const DATA_DIR = path.join(__dirname, '..', 'data');
const TASK_PATH = path.join(DATA_DIR, 'tasks.json');
const TASK_TMP_PATH = path.join(DATA_DIR, 'tasks.tmp.json');
const MAX_TASKS = Math.max(50, Math.min(1000, parseInt(process.env.TASK_HISTORY_LIMIT, 10) || 300));
const ACTIVE_STATES = new Set(['running', 'pausing']);
const DEFAULT_RECOVERABLE_TYPES = new Set(['ai-recognition']);

let loaded = false;
let tasks = [];
let writeChain = Promise.resolve();

async function ensureLoaded() {
    if (loaded) return;
    await fs.mkdir(DATA_DIR, { recursive: true });
    try {
        const raw = await fs.readFile(TASK_PATH, 'utf8');
        const parsed = JSON.parse(raw);
        tasks = Array.isArray(parsed) ? parsed : [];
    } catch {
        tasks = [];
        await saveTasks();
    }
    loaded = true;
}

function publicTask(task = {}) {
    return {
        id: task.id,
        type: task.type,
        title: task.title,
        state: task.state,
        phase: task.phase,
        message: task.message,
        progress: Math.max(0, Math.min(100, Math.round(Number(task.progress) || 0))),
        total: Number(task.total) || 0,
        processed: Number(task.processed) || 0,
        successCount: Number(task.successCount) || 0,
        failCount: Number(task.failCount) || 0,
        retryCount: Number(task.retryCount) || 0,
        payload: task.payload || {},
        result: task.result || {},
        error: task.error || '',
        createdAt: task.createdAt || '',
        updatedAt: task.updatedAt || '',
        finishedAt: task.finishedAt || '',
        history: Array.isArray(task.history) ? task.history.slice(-30) : []
    };
}

async function saveTasks() {
    const data = JSON.stringify(tasks.slice(0, MAX_TASKS), null, 2);
    await fs.writeFile(TASK_TMP_PATH, data, 'utf8');
    await fs.rename(TASK_TMP_PATH, TASK_PATH);
}

async function persist() {
    writeChain = writeChain.then(saveTasks, saveTasks);
    return writeChain;
}

function appendHistory(task, patch = {}) {
    if (!Array.isArray(task.history)) task.history = [];
    const entry = {
        at: new Date().toISOString(),
        state: patch.state || task.state,
        phase: patch.phase || task.phase || '',
        message: patch.message || patch.error || task.message || ''
    };
    task.history.push(entry);
    if (task.history.length > 80) task.history = task.history.slice(-80);
}

async function createTask(type, input = {}) {
    await ensureLoaded();
    const now = new Date().toISOString();
    const task = {
        id: input.id || generateId(),
        type,
        title: input.title || type,
        state: input.state || 'queued',
        phase: input.phase || '等待中',
        message: input.message || '等待处理',
        progress: Number(input.progress) || 0,
        total: Number(input.total) || 0,
        processed: Number(input.processed) || 0,
        successCount: Number(input.successCount) || 0,
        failCount: Number(input.failCount) || 0,
        retryCount: Number(input.retryCount) || 0,
        payload: input.payload || {},
        result: input.result || {},
        error: input.error || '',
        createdAt: now,
        updatedAt: now,
        finishedAt: input.finishedAt || '',
        history: []
    };
    appendHistory(task, task);
    tasks = [task, ...tasks.filter((item) => item.id !== task.id)].slice(0, MAX_TASKS);
    await persist();
    return publicTask(task);
}

async function updateTask(id, patch = {}) {
    await ensureLoaded();
    const task = tasks.find((item) => item.id === id);
    if (!task) return null;
    Object.assign(task, patch, { updatedAt: new Date().toISOString() });
    if (['done', 'success', 'failed', 'failure', 'cancelled'].includes(task.state) && !task.finishedAt) {
        task.finishedAt = task.updatedAt;
    }
    appendHistory(task, patch);
    tasks = [task, ...tasks.filter((item) => item.id !== id)].slice(0, MAX_TASKS);
    await persist();
    return publicTask(task);
}

async function getTask(id) {
    await ensureLoaded();
    const task = tasks.find((item) => item.id === id);
    return task ? publicTask(task) : null;
}

async function listTasks(options = {}) {
    await ensureLoaded();
    const type = String(options.type || '').trim();
    const state = String(options.state || '').trim();
    const limit = Math.max(1, Math.min(200, parseInt(options.limit, 10) || 50));
    return tasks
        .filter((task) => !type || task.type === type)
        .filter((task) => !state || task.state === state)
        .slice(0, limit)
        .map(publicTask);
}

async function findRecoverableTasks(type) {
    await ensureLoaded();
    return tasks
        .filter((task) => task.type === type)
        .filter((task) => ['queued', 'running', 'pausing'].includes(task.state))
        .map(publicTask);
}

async function markInterruptedTasks(options = {}) {
    await ensureLoaded();
    const recoverableTypes = new Set(
        Array.isArray(options.excludeTypes) ? options.excludeTypes : [...DEFAULT_RECOVERABLE_TYPES]
    );
    const now = new Date().toISOString();
    let interrupted = 0;

    for (const task of tasks) {
        if (!ACTIVE_STATES.has(task.state)) continue;
        if (recoverableTypes.has(task.type)) continue;

        task.state = 'failed';
        task.phase = '已中断';
        task.message = '服务重启后发现任务未完成，已标记为中断';
        task.error = task.error || '任务中断';
        task.updatedAt = now;
        task.finishedAt = task.finishedAt || now;
        appendHistory(task, {
            state: task.state,
            phase: task.phase,
            message: task.message
        });
        interrupted += 1;
    }

    if (interrupted > 0) await persist();
    return { interrupted };
}

async function initTaskStore() {
    await ensureLoaded();
}

module.exports = {
    TASK_PATH,
    initTaskStore,
    createTask,
    updateTask,
    getTask,
    listTasks,
    findRecoverableTasks,
    markInterruptedTasks
};
