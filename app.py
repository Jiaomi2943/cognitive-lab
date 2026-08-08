"""
Cognitive Lab — 在线认知实验平台
时间辨别 & 位置辨别任务 + RNN 模型对比
"""
import os, sys, json, csv, io, sqlite3
import numpy as np
from datetime import datetime
from flask import Flask, render_template, request, jsonify, session, send_file

# ── 尝试加载 RNN 模型 ──────────────────────────────────────────
RNN_AVAILABLE = False
_rnn_model_cache = {}
_device = None

try:
    _rnn_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', 'TimeLocRNN (2)', 'RNN代码'))
    if not os.path.isdir(_rnn_dir):
        _rnn_dir = r'D:\360MoveData\Users\86136\Desktop\TimeLocRNN (2)\RNN代码'
    sys.path.insert(0, _rnn_dir)
    import torch
    from rnn_network import RNNModel
    from tasks import generate_trials
    from trainer import load_hp
    _device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    RNN_AVAILABLE = True
    print(f"[RNN] Model inference enabled (device={_device})")
except Exception as e:
    print(f"[RNN] 模型推理不可用: {e}")

# ── Flask ───────────────────────────────────────────────────────
app = Flask(__name__)
app.secret_key = 'cognitive-lab-2024'

DB_PATH = os.path.join(os.path.dirname(__file__), 'data', 'experiment.db')


def get_db():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def init_db():
    conn = sqlite3.connect(DB_PATH)
    c = conn.cursor()
    c.execute('''CREATE TABLE IF NOT EXISTS participants (
        id TEXT PRIMARY KEY, created_at TEXT DEFAULT CURRENT_TIMESTAMP)''')
    c.execute('''CREATE TABLE IF NOT EXISTS trials (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        participant_id TEXT,
        task TEXT,
        trial_num INTEGER,
        level_idx INTEGER,
        stimulus_value REAL,
        correct_answer INTEGER,
        participant_response INTEGER,
        rt_ms REAL,
        correct INTEGER,
        created_at TEXT DEFAULT CURRENT_TIMESTAMP)''')
    conn.commit()
    conn.close()


init_db()


# ── RNN 推理工具 ────────────────────────────────────────────────
def _get_rnn_model(task):
    """加载或从缓存取 RNN 模型"""
    if not RNN_AVAILABLE:
        return None, None

    cache_key = task
    if cache_key in _rnn_model_cache:
        return _rnn_model_cache[cache_key]

    model_map = {
        'TimeDiscrim': os.path.join(_rnn_dir, 'TimeLocRNN_Results_Exp3', 'Exp3_Short120_TimeDiscrim'),
        'LocDiscrim':  os.path.join(_rnn_dir, 'TimeLocRNN_Results_Exp1', 'Exp1_PosBase0.3_LocDiscrim'),
    }
    model_dir = model_map.get(task)
    if not model_dir or not os.path.isdir(model_dir):
        print(f"[RNN] Model directory not found: {model_dir}")
        return None, None

    hp = load_hp(model_dir)
    model = RNNModel(hp).to(_device)
    pth = os.path.join(model_dir, 'model_MinCost.pth')
    model.load_state_dict(torch.load(pth, map_location=_device))
    model.eval()

    _rnn_model_cache[cache_key] = (model, hp)
    return model, hp


def rnn_predict(task, stimulus_value):
    """对单个刺激值跑 RNN 推理，返回预测标签和置信度"""
    if not RNN_AVAILABLE:
        return None

    model, hp = _get_rnn_model(task)
    if model is None:
        return None

    batch_size = 32
    with torch.no_grad():
        if task == 'TimeDiscrim':
            hp_override = {'short_dur': stimulus_value, 'long_dur': stimulus_value,
                           'p_pos1': 0.5, 'p_long': 0.5, 'swap_labels': False}
            trial = generate_trials('TimeDiscrim', hp, 'random',
                                    batch_size=batch_size, noise_on=False, **hp_override)
        else:
            hp_override = {'pos1_base': 0.3, 'delta_theta': stimulus_value,
                           'p_pos1': 0.5, 'p_long': 0.5, 'swap_labels': False}
            trial = generate_trials('LocDiscrim', hp, 'random',
                                    batch_size=batch_size, noise_on=False, **hp_override)

        x = torch.tensor(trial.x, dtype=torch.float32).to(_device)
        y = torch.tensor(trial.y, dtype=torch.float32).to(_device)
        c_mask = torch.tensor(trial.c_mask, dtype=torch.float32).to(_device)

        _, y_hat = model(x)
        y_hat = y_hat.reshape(-1, hp['n_output'])
        y_flat = y.reshape(-1, hp['n_output'])
        c_flat = c_mask.reshape(-1, hp['n_output'])

        valid = c_flat[:, 0] > 0
        if not valid.any():
            return None

        preds = (y_hat[valid, 0] > 0.4).float()
        trues = (y_flat[valid, 0] > 0.4).float()
        acc = (preds == trues).float().mean().item()
        conf = y_hat[valid, 0].mean().item()

    return {'accuracy': round(acc, 4), 'confidence': round(conf, 4),
            'n_samples': int(valid.sum().item())}


def rnn_psychometric(task, levels):
    """对多个刺激水平批量跑 RNN，返回心理物理曲线"""
    results = []
    for lv in levels:
        r = rnn_predict(task, lv)
        results.append({
            'level': lv,
            'accuracy': r['accuracy'] if r else None,
            'confidence': r['confidence'] if r else None,
        })
    return results


# ── 心理物理函数拟合 ────────────────────────────────────────────
def fit_psychometric(levels, accuracies):
    """用累积高斯拟合心理物理曲线，返回拟合参数"""
    from scipy.optimize import curve_fit

    levels = np.array(levels, dtype=float)
    acc = np.array(accuracies, dtype=float)
    valid = ~np.isnan(acc)
    levels, acc = levels[valid], acc[valid]

    if len(levels) < 3:
        return None

    def cum_gauss(x, mu, sigma, lapse):
        from scipy.stats import norm
        return 0.5 + (0.5 - lapse) * (2 * norm.cdf(x, mu, sigma) - 1)

    try:
        popt, _ = curve_fit(cum_gauss, levels, acc,
                            p0=[np.median(levels), np.std(levels), 0.02],
                            bounds=([levels.min(), 0.001, 0], [levels.max(), levels.ptp()*5, 0.1]),
                            maxfev=5000)
        x_fit = np.linspace(levels.min(), levels.max(), 100)
        y_fit = cum_gauss(x_fit, *popt)
        threshold = popt[0]  # PSE / 50% threshold
        return {
            'mu': float(popt[0]),
            'sigma': float(popt[1]),
            'lapse': float(popt[2]),
            'x_fit': x_fit.tolist(),
            'y_fit': y_fit.tolist(),
        }
    except Exception:
        return None


# ── 路由 ─────────────────────────────────────────────────────────
@app.route('/')
def index():
    return render_template('index.html')


@app.route('/api/register', methods=['POST'])
def register():
    data = request.json
    pid = (data.get('participant_id', '') or '').strip()
    if not pid:
        return jsonify({'error': '请输入参与者 ID'}), 400
    conn = get_db()
    conn.execute('INSERT OR IGNORE INTO participants (id) VALUES (?)', (pid,))
    conn.commit()
    conn.close()
    session['participant_id'] = pid
    return jsonify({'status': 'ok', 'participant_id': pid})


@app.route('/api/save_trials', methods=['POST'])
def save_trials():
    data = request.json
    pid = data.get('participant_id', session.get('participant_id', 'anonymous'))
    task = data.get('task', '')
    trials = data.get('trials', [])

    conn = get_db()
    saved = 0
    for t in trials:
        conn.execute('''INSERT INTO trials
            (participant_id, task, trial_num, level_idx, stimulus_value,
             correct_answer, participant_response, rt_ms, correct)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)''',
            (pid, task, t['trial_num'], t['level_idx'], t['stimulus_value'],
             t['correct_answer'], t['response'], t['rt_ms'], t['correct']))
        saved += 1
    conn.commit()
    conn.close()

    return jsonify({'status': 'ok', 'saved': saved})


@app.route('/api/results/<participant_id>')
def results(participant_id):
    task = request.args.get('task', 'TimeDiscrim')
    conn = get_db()
    rows = conn.execute(
        'SELECT * FROM trials WHERE participant_id=? AND task=? ORDER BY trial_num',
        (participant_id, task)).fetchall()
    conn.close()

    if not rows:
        return jsonify({'error': '没有找到数据'}), 404

    # 按 stimulus_value 分组计算准确率
    from collections import defaultdict
    by_level = defaultdict(lambda: {'correct': 0, 'total': 0, 'rts': []})
    for r in rows:
        lv = r['stimulus_value']
        by_level[lv]['correct'] += r['correct']
        by_level[lv]['total'] += 1
        by_level[lv]['rts'].append(r['rt_ms'])

    levels = sorted(by_level.keys())
    psych_data = []
    for lv in levels:
        d = by_level[lv]
        acc = d['correct'] / d['total'] if d['total'] > 0 else 0
        psych_data.append({
            'level': lv,
            'accuracy': round(acc, 4),
            'n': d['total'],
            'mean_rt': round(np.mean(d['rts']), 1),
        })

    fit = fit_psychometric(levels, [p['accuracy'] for p in psych_data])

    # RNN 对比
    rnn_data = None
    if RNN_AVAILABLE:
        rnn_data = rnn_psychometric(task, levels)

    n_correct = sum(r['correct'] for r in rows)
    n_total = len(rows)

    return jsonify({
        'participant_id': participant_id,
        'task': task,
        'n_trials': n_total,
        'overall_accuracy': round(n_correct / n_total, 4) if n_total > 0 else 0,
        'psychometric': psych_data,
        'fit': fit,
        'rnn': rnn_data,
    })


@app.route('/api/export/<participant_id>')
def export_csv(participant_id):
    task = request.args.get('task', '')
    conn = get_db()
    if task:
        rows = conn.execute(
            'SELECT * FROM trials WHERE participant_id=? AND task=? ORDER BY trial_num',
            (participant_id, task)).fetchall()
    else:
        rows = conn.execute(
            'SELECT * FROM trials WHERE participant_id=? ORDER BY task, trial_num',
            (participant_id,)).fetchall()
    conn.close()

    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow(['participant_id', 'task', 'trial_num', 'level_idx',
                     'stimulus_value', 'correct_answer', 'response',
                     'rt_ms', 'correct', 'created_at'])
    for r in rows:
        writer.writerow([r['participant_id'], r['task'], r['trial_num'],
                         r['level_idx'], r['stimulus_value'],
                         r['correct_answer'], r['participant_response'],
                         r['rt_ms'], r['correct'], r['created_at']])

    output.seek(0)
    return send_file(io.BytesIO(output.getvalue().encode('utf-8')),
                     mimetype='text/csv',
                     as_attachment=True,
                     download_name=f'{participant_id}_{task or "all"}.csv')


@app.route('/api/rnn_status')
def rnn_status():
    return jsonify({'available': RNN_AVAILABLE})


if __name__ == '__main__':
    print(f"\n  Cognitive Lab started: http://127.0.0.1:5000")
    print(f"  RNN model: {'available' if RNN_AVAILABLE else 'not available'}\n")
    app.run(debug=True, host='0.0.0.0', port=5000)
