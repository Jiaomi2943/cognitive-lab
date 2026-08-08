/* ═══════════════════════════════════════════════════════════════════
   Cognitive Lab — 在线认知实验平台
   ===================================================================
   时间辨别 & 位置辨别任务 + RNN 模型对比
   ═══════════════════════════════════════════════════════════════════ */

// ── 常量 & 配置 ──────────────────────────────────────────────────
const TASK_CONFIG = {
    TimeDiscrim: {
        name: '时间辨别',
        levels: [60, 90, 120, 150, 180],
        nPerLevel: 10,
        respLabels: ['短 Short', '长 Long'],
        getCorrect: (val) => val < 120 ? 0 : 1,
        levelLabel: (v) => v + ' ms',
        xAxisLabel: '刺激时长 (ms)',
    },
    LocDiscrim: {
        name: '位置辨别',
        levels: [0.1, 0.2, 0.3, 0.5, 0.7],
        nPerLevel: 10,
        respLabels: ['位置 1', '位置 2'],
        // pos1_base=0.3π, pos2=pos1+Δθ, correct随机 50/50
        levelLabel: (v) => (v * 180).toFixed(0) + '°',
        xAxisLabel: '角度间隔 Δθ (度)',
    },
};

const ITI_MS = 800;
const FIXATION_MS = 500;
const LOC_STIM_MS = 400;
const FEEDBACK_MS = 400;

const CANVAS_SIZE = 500;
const CX = 250, CY = 250;
const TRACK_R = 170;
const DOT_R = 22;
const POS1_BASE = 0.3;  // × π

// ── 全局状态 ─────────────────────────────────────────────────────
const S = {
    pid: '',
    task: null,
    trials: [],
    trialIdx: 0,
    results: [],
    trialStart: 0,
    stimOn: 0,
    canvas: null,
    ctx: null,
};

// ── 视图切换 ─────────────────────────────────────────────────────
function showView(name) {
    document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
    const el = document.getElementById('view-' + name);
    if (el) el.classList.add('active');
    S.view = name;
}

// ── 任务选择 ─────────────────────────────────────────────────────
function selectTask(task, btn) {
    document.querySelectorAll('.task-btn').forEach(b => b.classList.remove('selected'));
    btn.classList.add('selected');
    S.task = task;
    document.getElementById('btn-start').disabled = false;
}

// ── 参与者注册 ───────────────────────────────────────────────────
async function register() {
    const pid = document.getElementById('pid-input').value.trim();
    const errEl = document.getElementById('welcome-error');
    if (!pid) { errEl.textContent = '请输入参与者 ID'; return false; }
    if (!S.task) { errEl.textContent = '请选择一个实验任务'; return false; }

    try {
        const r = await fetch('/api/register', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ participant_id: pid }),
        });
        if (!r.ok) { errEl.textContent = '注册失败，请重试'; return false; }
        S.pid = pid;
        document.getElementById('nav-info').textContent = `参与者: ${pid} ｜ 任务: ${TASK_CONFIG[S.task].name}`;
        return true;
    } catch (e) {
        errEl.textContent = '服务器连接失败';
        return false;
    }
}

// ── 进入指导语 ──────────────────────────────────────────────────
async function goToInstructions() {
    const ok = await register();
    if (!ok) return;

    const cfg = TASK_CONFIG[S.task];
    document.getElementById('instr-title').textContent = '📋 ' + cfg.name + ' — 指导语';

    let body = '';
    if (S.task === 'TimeDiscrim') {
        body = `
            <p>在这个任务中，屏幕中央会出现一个<b>白色圆点</b>，持续一定时间后消失。</p>
            <h3>你的任务</h3>
            <ul>
                <li>判断圆点呈现的时间是 <b>"短"</b> 还是 <b>"长"</b></li>
                <li>如果觉得短，按 <b>左边按钮</b>；觉得长，按 <b>右边按钮</b></li>
                <li>请尽量 <b>又快又准</b> 地做出判断</li>
            </ul>
            <h3>实验信息</h3>
            <ul>
                <li>共 50 个试次，约 3 分钟完成</li>
                <li>结束后可看到你的心理物理曲线和 AI 模型对比</li>
            </ul>`;
    } else {
        body = `
            <p>在这个任务中，屏幕上会出现一个<b>圆形轨道</b>，上面有两个位置标记。</p>
            <p>其中一个位置会<b>短暂亮起</b>，然后熄灭。</p>
            <h3>你的任务</h3>
            <ul>
                <li>判断是 <b>哪个位置</b> 亮起了</li>
                <li>如果觉得是位置 1，按 <b>左边按钮</b>；觉得是位置 2，按 <b>右边按钮</b></li>
                <li>两个位置可能很近，请仔细观察</li>
                <li>请尽量 <b>又快又准</b> 地做出判断</li>
            </ul>
            <h3>实验信息</h3>
            <ul>
                <li>共 50 个试次，约 3 分钟完成</li>
                <li>结束后可看到你的心理物理曲线和 AI 模型对比</li>
            </ul>`;
    }
    document.getElementById('instr-body').innerHTML = body;
    showView('instructions');
}

// ── 生成试次列表 ─────────────────────────────────────────────────
function generateTrials() {
    const cfg = TASK_CONFIG[S.task];
    const trials = [];
    cfg.levels.forEach((lv, li) => {
        for (let i = 0; i < cfg.nPerLevel; i++) {
            const t = { level_idx: li, stimulus_value: lv };
            if (S.task === 'LocDiscrim') {
                t.correct_answer = Math.round(Math.random());
            } else {
                t.correct_answer = cfg.getCorrect(lv);
            }
            trials.push(t);
        }
    });
    // 打乱
    for (let i = trials.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [trials[i], trials[j]] = [trials[j], trials[i]];
    }
    trials.forEach((t, i) => t.trial_num = i + 1);
    return trials;
}

// ── Canvas 工具 ──────────────────────────────────────────────────
function getCanvas() {
    if (!S.canvas) {
        S.canvas = document.getElementById('stimulus-canvas');
        S.ctx = S.canvas.getContext('2d');
    }
    return { c: S.canvas, ctx: S.ctx };
}

function clearCanvas() {
    const { c, ctx } = getCanvas();
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, c.width, c.height);
}

function angleToXY(anglePI) {
    const rad = anglePI * Math.PI;
    return { x: CX + TRACK_R * Math.cos(rad), y: CY - TRACK_R * Math.sin(rad) };
}

function drawFixation() {
    clearCanvas();
    const { ctx } = getCanvas();
    ctx.strokeStyle = 'rgba(255,255,255,0.5)';
    ctx.lineWidth = 2;
    const s = 12;
    ctx.beginPath();
    ctx.moveTo(CX - s, CY); ctx.lineTo(CX + s, CY);
    ctx.moveTo(CX, CY - s); ctx.lineTo(CX, CY + s);
    ctx.stroke();
}

function drawTimeStimulus() {
    clearCanvas();
    const { ctx } = getCanvas();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(CX, CY, DOT_R, 0, Math.PI * 2);
    ctx.fill();
}

function drawLocationScene(deltaTheta) {
    clearCanvas();
    const { ctx } = getCanvas();
    const pos1 = angleToXY(POS1_BASE);
    const pos2 = angleToXY(POS1_BASE + deltaTheta);

    // 轨道
    ctx.strokeStyle = 'rgba(255,255,255,0.12)';
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 8]);
    ctx.beginPath();
    ctx.arc(CX, CY, TRACK_R, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);

    // 两个位置标记
    [{ p: pos1, label: '1' }, { p: pos2, label: '2' }].forEach(({ p, label }) => {
        ctx.strokeStyle = 'rgba(255,255,255,0.5)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(p.x, p.y, DOT_R + 3, 0, Math.PI * 2);
        ctx.stroke();

        ctx.fillStyle = 'rgba(255,255,255,0.3)';
        ctx.font = '14px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, p.x, p.y);
    });
}

function highlightPosition(deltaTheta, which) {
    // which: 0 = pos1, 1 = pos2
    drawLocationScene(deltaTheta);
    const { ctx } = getCanvas();
    const pos = which === 0 ? angleToXY(POS1_BASE) : angleToXY(POS1_BASE + deltaTheta);
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(pos.x, pos.y, DOT_R, 0, Math.PI * 2);
    ctx.fill();
}

function drawFeedback(isCorrect) {
    const { ctx } = getCanvas();
    // Semi-transparent overlay
    ctx.fillStyle = isCorrect ? 'rgba(34,197,94,0.15)' : 'rgba(239,68,68,0.15)';
    ctx.fillRect(0, 0, 500, 500);
    ctx.fillStyle = isCorrect ? '#22c55e' : '#ef4444';
    ctx.font = 'bold 28px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(isCorrect ? '✓ 正确' : '✗ 错误', CX, CY);
}

// ── 实验流程 ─────────────────────────────────────────────────────
function startExperiment() {
    S.trials = generateTrials();
    S.trialIdx = 0;
    S.results = [];
    showView('experiment');
    document.getElementById('exp-progress').textContent = `试次 1 / ${S.trials.length}`;
    document.getElementById('exp-accuracy').textContent = '--';
    document.getElementById('response-area').classList.add('hidden');
    document.getElementById('feedback-area').classList.add('hidden');

    // 设置响应按钮
    const cfg = TASK_CONFIG[S.task];
    document.getElementById('resp-btn-0').textContent = cfg.respLabels[0];
    document.getElementById('resp-btn-1').textContent = cfg.respLabels[1];

    setTimeout(() => runTrial(), 500);
}

function runTrial() {
    if (S.trialIdx >= S.trials.length) {
        return finishExperiment();
    }

    const trial = S.trials[S.trialIdx];
    const cfg = TASK_CONFIG[S.task];
    document.getElementById('exp-progress').textContent =
        `试次 ${S.trialIdx + 1} / ${S.trials.length}`;
    document.getElementById('response-area').classList.add('hidden');
    document.getElementById('feedback-area').classList.add('hidden');

    // Phase 1: Fixation
    drawFixation();
    S.trialStart = performance.now();

    setTimeout(() => {
        // Phase 2: Stimulus
        S.stimOn = performance.now();
        if (S.task === 'TimeDiscrim') {
            drawTimeStimulus();
        } else {
            highlightPosition(trial.stimulus_value, trial.correct_answer);
        }

        const stimDur = S.task === 'TimeDiscrim' ? trial.stimulus_value : LOC_STIM_MS;

        setTimeout(() => {
            // Phase 3: Response
            if (S.task === 'TimeDiscrim') {
                clearCanvas();
            } else {
                drawLocationScene(trial.stimulus_value);
            }
            document.getElementById('response-area').classList.remove('hidden');
            S.stimOn = performance.now();  // mark response window start
        }, stimDur);

    }, FIXATION_MS);
}

function recordResponse(response) {
    const rt = performance.now() - S.stimOn;
    const trial = S.trials[S.trialIdx];
    const correct = response === trial.correct_answer ? 1 : 0;

    S.results.push({
        trial_num: trial.trial_num,
        level_idx: trial.level_idx,
        stimulus_value: trial.stimulus_value,
        correct_answer: trial.correct_answer,
        response: response,
        rt_ms: Math.round(rt),
        correct: correct,
    });

    // 隐藏响应按钮
    document.getElementById('response-area').classList.add('hidden');

    // Feedback
    drawFeedback(correct === 1);
    document.getElementById('feedback-area').classList.remove('hidden');
    document.getElementById('feedback-area').textContent = correct ? '✓ 正确' : '✗ 错误';
    document.getElementById('feedback-area').style.color = correct ? '#22c55e' : '#ef4444';

    // 更新准确率
    const nCorrect = S.results.filter(r => r.correct).length;
    document.getElementById('exp-accuracy').textContent =
        `准确率: ${(nCorrect / S.results.length * 100).toFixed(0)}%`;

    S.trialIdx++;

    setTimeout(() => {
        document.getElementById('feedback-area').classList.add('hidden');
        runTrial();
    }, FEEDBACK_MS);
}

// 响应按钮绑定
document.getElementById('resp-btn-0').addEventListener('click', () => recordResponse(0));
document.getElementById('resp-btn-1').addEventListener('click', () => recordResponse(1));

// 键盘响应 (左箭头=0, 右箭头=1)
document.addEventListener('keydown', (e) => {
    if (S.view !== 'experiment') return;
    if (document.getElementById('response-area').classList.contains('hidden')) return;
    if (e.key === 'ArrowLeft' || e.key === 'a') recordResponse(0);
    if (e.key === 'ArrowRight' || e.key === 'd') recordResponse(1);
});

// ── 实验结束 → 提交数据 → 显示结果 ──────────────────────────────
async function finishExperiment() {
    showView('results');
    document.getElementById('results-summary').innerHTML =
        '<p style="text-align:center;color:var(--text-muted)">正在计算心理物理曲线...</p>';

    // 保存到服务器
    try {
        await fetch('/api/save_trials', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                participant_id: S.pid,
                task: S.task,
                trials: S.results,
            }),
        });
    } catch (e) { console.warn('保存失败', e); }

    // 获取分析结果
    const url = `/api/results/${S.pid}?task=${S.task}`;
    let data;
    try {
        const r = await fetch(url);
        data = await r.json();
    } catch (e) {
        document.getElementById('results-summary').innerHTML =
            '<p style="color:var(--red)">无法加载结果</p>';
        return;
    }

    renderResults(data);
}

// ── 渲染结果 ─────────────────────────────────────────────────────
function renderResults(data) {
    const cfg = TASK_CONFIG[S.task];

    // Summary stats
    document.getElementById('results-summary').innerHTML = `
        <div class="stat-tile">
            <div class="stat-value">${(data.overall_accuracy * 100).toFixed(1)}%</div>
            <div class="stat-label">总体正确率</div>
        </div>
        <div class="stat-tile">
            <div class="stat-value">${data.n_trials}</div>
            <div class="stat-label">完成试次</div>
        </div>
        ${data.fit ? `
        <div class="stat-tile">
            <div class="stat-value">${cfg.levelLabel(data.fit.mu)}</div>
            <div class="stat-label">50% 阈值 (PSE)</div>
        </div>` : ''}
    `;

    // Human psychometric
    const psych = data.psychometric;
    const humanCtx = document.getElementById('chart-human').getContext('2d');
    new Chart(humanCtx, {
        type: 'scatter',
        data: {
            datasets: [{
                label: '你的数据',
                data: psych.map(p => ({ x: p.level, y: p.accuracy * 100 })),
                backgroundColor: '#3b6df0',
                borderColor: '#3b6df0',
                pointRadius: 6,
                pointHoverRadius: 8,
            }],
        },
        options: {
            responsive: true,
            scales: {
                x: { title: { display: true, text: cfg.xAxisLabel } },
                y: { min: 30, max: 105, title: { display: true, text: '正确率 (%)' },
                     ticks: { callback: v => v + '%' } },
            },
            plugins: {
                annotation: data.fit ? {
                    annotations: {
                        line50: { type: 'line', yMin: 50, yMax: 50,
                                  borderColor: '#94a3b8', borderDash: [4, 4], borderWidth: 1 },
                    }
                } : {},
                tooltip: {
                    callbacks: {
                        label: ctx => `正确率: ${ctx.parsed.y.toFixed(1)}% (n=${psych[ctx.dataIndex].n})`,
                    }
                }
            },
            ...psychCurvePlugin(data.fit),
        },
    });

    // RNN comparison chart
    const rnnBox = document.getElementById('chart-rnn-box');
    if (data.rnn && data.rnn.length > 0) {
        const rnnCtx = document.getElementById('chart-rnn').getContext('2d');
        new Chart(rnnCtx, {
            type: 'scatter',
            data: {
                datasets: [
                    {
                        label: 'RNN 模型',
                        data: data.rnn.filter(d => d.accuracy != null).map(d => ({
                            x: d.level, y: (d.accuracy * 100).toFixed(1)
                        })),
                        backgroundColor: '#f59e0b',
                        borderColor: '#f59e0b',
                        pointRadius: 6,
                        pointStyle: 'triangle',
                    },
                    {
                        label: '你的数据',
                        data: psych.map(p => ({ x: p.level, y: (p.accuracy * 100).toFixed(1) })),
                        backgroundColor: '#3b6df0',
                        borderColor: '#3b6df0',
                        pointRadius: 5,
                    },
                ],
            },
            options: {
                responsive: true,
                scales: {
                    x: { title: { display: true, text: cfg.xAxisLabel } },
                    y: { min: 30, max: 105, title: { display: true, text: '正确率 (%)' },
                         ticks: { callback: v => v + '%' } },
                },
            },
        });
    } else {
        rnnBox.innerHTML = '<h3>🤖 RNN 模型对比</h3><p style="color:var(--text-muted);padding:20px">RNN 模型不可用（需安装 PyTorch 并训练模型）</p>';
    }
}

// 在曲线图上叠加拟合线
function psychCurvePlugin(fit) {
    if (!fit) return {};
    return {
        plugins: {
            afterDatasetsDraw(chart) {
                const ctx = chart.ctx;
                const xAxis = chart.scales.x;
                const yAxis = chart.scales.y;
                ctx.save();
                ctx.beginPath();
                ctx.strokeStyle = '#ef4444';
                ctx.lineWidth = 2;
                ctx.setLineDash([]);
                for (let i = 0; i < fit.x_fit.length; i++) {
                    const x = xAxis.getPixelForValue(fit.x_fit[i]);
                    const y = yAxis.getPixelForValue(fit.y_fit[i] * 100);
                    if (i === 0) ctx.moveTo(x, y);
                    else ctx.lineTo(x, y);
                }
                ctx.stroke();
                ctx.restore();
            },
        },
    };
}

// ── CSV 导出 ─────────────────────────────────────────────────────
function downloadCSV() {
    window.open(`/api/export/${S.pid}?task=${S.task}`, '_blank');
}

// ── 重新开始 ────────────────────────────────────────────────────
function restartExperiment() {
    S.trials = [];
    S.trialIdx = 0;
    S.results = [];
    showView('welcome');
    document.getElementById('nav-info').textContent = '';
    document.getElementById('btn-start').disabled = true;
    document.querySelectorAll('.task-btn').forEach(b => b.classList.remove('selected'));
    S.task = null;
}

// ── 初始化 ───────────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', () => {
    showView('welcome');
    // 回车键快速注册
    document.getElementById('pid-input').addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && S.task && document.getElementById('pid-input').value.trim()) {
            goToInstructions();
        }
    });
});
