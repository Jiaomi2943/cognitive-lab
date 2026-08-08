# 🧠 Cognitive Lab — 在线认知实验平台

心理学在线实验平台，支持**时间辨别**和**位置辨别**任务，实时绘制心理物理曲线，并与 RNN 计算模型行为进行对比。

![Cognitive Lab 欢迎页](screenshot_welcome.png)

## 功能

- ⏱️ **时间辨别任务** — 判断刺激呈现时长（短/长），自适应难度
- 📍 **位置辨别任务** — 判断刺激在圆周上的位置，可变角度间隔
- 📊 **实时心理物理曲线** — 试次结束后自动生成累积高斯拟合曲线
- 🤖 **RNN 模型对比** — 加载已训练的 LeakyRNN 模型，对比人 vs AI 的行为
- 📥 **CSV 数据导出** — 一键导出完整试次数据，用于进一步统计分析

## 技术栈

| 层 | 技术 |
|----|------|
| **后端** | Python Flask + SQLite |
| **前端** | 原生 HTML5 Canvas + Chart.js |
| **模型推理** | PyTorch (RNNModel / LeakyRNN) |
| **数据分析** | NumPy + SciPy (心理物理曲线拟合) |

## 快速启动

```bash
# 1. 安装依赖
pip install -r requirements.txt

# 2. 启动服务器
python app.py

# 3. 浏览器打开
# http://127.0.0.1:5000
```

## 项目结构

```
cognitive_lab/
├── app.py                 # Flask 后端（API + RNN 推理）
├── templates/index.html   # 前端页面模板
├── static/
│   ├── style.css          # 样式
│   └── experiment.js      # 实验引擎（Canvas 渲染 + 心理物理曲线）
├── data/                  # SQLite 数据库
└── requirements.txt
```

## 部署

```bash
# Railway / Render 一键部署
# 启动命令: gunicorn app:app
```
