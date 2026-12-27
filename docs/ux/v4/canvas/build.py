#!/usr/bin/env python3
"""生成第四版设计画板的各个画面文件。"""
import json, os
FONT = "-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'PingFang SC', 'Helvetica Neue', system-ui, sans-serif"
INK, INK2 = '#17333C', '#55727B'

def page(name, title, w, h, body):
    html = f'''<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<title>{title}</title>
<script src="./support.js"></script>
</head>
<body>
<x-dc>
<helmet>
<style>
body{{margin:0}}
</style>
</helmet>
{body}
</x-dc>
<script type="text/x-dc" data-dc-script data-props='{{"$preview":{{"width":{w},"height":{h}}}}}'>
class Component extends DCLogic {{
renderVals() {{
return {{}};
}}
}}
</script>
</body>
</html>
'''
    open(os.path.join('project', name), 'w', encoding='utf-8').write(html)
    return html

def still(name, title, blob, alt, w=1280, h=800):
    body = (f'<div style="position: relative; width: {w}px; height: {h}px; overflow: hidden; background: #DCEEFF">\n'
            f'<img src="{blob}" alt="{alt}" style="display: block; width: {w}px; height: {h}px">\n</div>')
    page(name, title, w, h, body)

still('Summon.dc.html', '召唤', '/_blob/57b50cd7356fb6cf09a77461acb3c67d', '召唤：玻璃胶囊展开成输入条，里面写着“把这封邮件转发给张三，抄送李四”')
still('Main.dc.html', '执行中', '/_blob/e02eb491644090610315488fbd1036a4', '执行中：胶囊显示“正在填写抄送”，虚拟鼠标在写邮件的窗口里输入，窗口外缘有一圈流光')
still('Confirm.dc.html', '等你确认', '/_blob/f72b6d737739f4e2a4e5a46276c82851', '等你确认：胶囊展开成确认卡，列出收件人、抄送和主题，屏幕边缘变成暖色')
still('Done.dc.html', '做完了', '/_blob/08fc5c5642d04eb00ae43be746fa07d1', '做完了：胶囊显示“已发送给张三，抄送李四”')
still('Details.dc.html', '放大细节', '/_blob/8e8e39c70634541880fcc98beab96988', '四处放大细节：输入条、状态条和刚从胶囊里出来的虚拟鼠标、确认卡、点击时的涟漪', 1283, 803)

# ───────── 规格画面 ─────────
def h2(t): return f'<h2 style="margin: 0 0 14px; font-size: 17px; font-weight: 600; color: {INK}">{t}</h2>'
def swatch(name, value, fill, use):
    return (f'<div style="display: flex; align-items: center; gap: 12px">'
            f'<span style="flex: none; width: 44px; height: 44px; border-radius: 22px; background: {fill}; box-shadow: inset 0 0 0 1px rgba(23,51,60,0.08)"></span>'
            f'<span style="display: flex; flex-direction: column; gap: 2px"><span style="font-size: 14px; font-weight: 600; color: {INK}">{name}</span>'
            f'<span style="font-size: 12.5px; color: {INK2}">{value}，{use}</span></span></div>')
def two(a, b): return f'linear-gradient(90deg, {a} 0 50%, {b} 50% 100%)'
colors = ''.join([
    swatch('墨青', '#17333C', '#17333C', '主要文字和图标'),
    swatch('次要字', '#55727B', '#55727B', '说明和标签'),
    swatch('弱字', '#8FA6AD', '#8FA6AD', '占位文字'),
    swatch('灰蓝', '#9FB2B8', '#9FB2B8', '让出和停止'),
    swatch('薄荷', '#8FE8D0 / #35CDA9', two('#8FE8D0', '#35CDA9'), '流光、主按钮'),
    swatch('湖蓝', '#88D4F8 / #43AEEE', two('#88D4F8', '#43AEEE'), '流光、输入光标'),
    swatch('雾紫', '#B9C0FF / #8E9CF6', two('#B9C0FF', '#8E9CF6'), '流光'),
    swatch('蜜桃', '#FFCBB3 / #FF9F7C', two('#FFCBB3', '#FF9F7C'), '只在等你确认时'),
])
def bar(grad, cap):
    return (f'<div style="display: flex; flex-direction: column; gap: 7px"><span style="height: 26px; border-radius: 13px; background: {grad}; box-shadow: inset 0 0 0 1px rgba(23,51,60,0.06)"></span>'
            f'<span style="font-size: 12.5px; color: {INK2}">{cap}</span></div>')
light = (bar('linear-gradient(90deg, #8FE8D0, #88D4F8, #B9C0FF, #FFFFFF, #8FE8D0, #88D4F8, #B9C0FF)', '常态：薄荷、湖蓝、雾紫，夹一段白。匀速旋转，每秒约 67.5 度，3.2 秒呼吸一次')
         + bar('linear-gradient(90deg, #FFCBB3, #FFE9C8, #FFB69A, #FFFFFF, #FFCBB3, #FFE9C8, #FFB69A)', '等你确认：换成蜜桃和奶油色。屏幕边缘和胶囊背后同时变暖'))
def sample(size, weight, text, cap):
    return (f'<div style="display: flex; flex-direction: column; gap: 3px"><span style="font-size: {size}px; font-weight: {weight}; color: {INK}; line-height: 1.35">{text}</span>'
            f'<span style="font-size: 12.5px; color: {INK2}">{cap}</span></div>')
types = ''.join([
    sample(20, 600, '把这封邮件转发给张三，抄送李四', '20 半粗，输入和你说的话'),
    sample(18, 600, '要发送这封邮件吗？', '18 半粗，确认卡的问话'),
    sample(15, 600, '正在填写收件人', '15 半粗，状态、结果、按钮'),
    sample(14, 400, '收件人　张三', '14 常规，事实面板'),
    sample(13, 400, '发出后无法撤回，所以先问你一声。', '13 常规，说明和依据'),
])
def table(head, rows, cols):
    grid = f'display: grid; grid-template-columns: {cols}; column-gap: 16px'
    out = f'<div style="{grid}; padding: 0 0 8px; font-size: 12.5px; color: {INK2}">' + ''.join(f'<span>{c}</span>' for c in head) + '</div>'
    for r in rows:
        out += (f'<div style="{grid}; padding: 8px 0; box-shadow: inset 0 1px 0 rgba(23,51,60,0.09); font-size: 13.5px; line-height: 1.45; color: {INK}">'
                + f'<span style="font-weight: 600">{r[0]}</span>' + ''.join(f'<span>{c}</span>' for c in r[1:]) + '</div>')
    return f'<div style="display: flex; flex-direction: column">{out}</div>'
forms = table(['形态', '尺寸', '里面有什么'], [
    ['待命', '66 × 44', '虚拟鼠标的图标'],
    ['输入', '600 × 60', '光珠、文字、麦克风、开始钮'],
    ['状态', '宽随文字，高 46', '光珠、一句“正在……”、停止钮'],
    ['确认', '宽 432，高随内容', '问话、原因、事实面板、两个按钮、倒计时条'],
    ['让出', '宽随内容，高 46', '静止的光珠、一句话、继续、结束'],
    ['完成', '宽随文字，高 46 或 62', '对勾、一句结果，第二行是依据'],
    ['已停止', '宽随文字，高 46', '灰色圆点、“已停止”'],
], '76px 168px 1fr')
motion = table(['动效', '时长', '说明'], [
    ['胶囊变形', '约 0.7 秒', '宽高走弹簧，过冲约 5%'],
    ['内容换场', '0.18 秒退，0.34 秒进', '旧的上浮虚化，新的落下由虚到实'],
    ['变形高光', '约 0.8 秒', '一道高光从左扫到右'],
    ['鼠标飞行', '0.18 至 0.45 秒', '距离除以 1400；弧线，最多倾斜 8 度，4 个拖影'],
    ['点击', '0.27 秒', '缩到 0.86 再弹回'],
    ['涟漪', '0.6 秒', '半径从 5 到 32'],
    ['开始和完成', '约 1.1 秒', '屏幕边缘和胶囊背后亮起一次'],
], '76px 168px 1fr')
keys = table(['做什么', '按键', '什么时候生效'], [
    ['召唤', '⌃⇧ 空格', '任何时候'],
    ['急停', '一秒内两次 esc', '任何时候'],
    ['开始、确认', '↩', '胶囊有键盘焦点时'],
    ['取消', 'esc', '胶囊有键盘焦点时'],
], '76px 168px 1fr')

W, H = 1280, 1200
col = 'display: flex; flex-direction: column; gap: 36px; min-width: 0'
spec = f'''<div style="width: {W}px; height: {H}px; box-sizing: border-box; padding: 56px; background: #F7FBFC; font-family: {FONT}; display: flex; flex-direction: column; gap: 36px">
<div style="display: flex; flex-direction: column; gap: 8px">
<h1 style="margin: 0; font-size: 30px; font-weight: 700; color: {INK}">外壳设计规格</h1>
<p style="margin: 0; font-size: 15px; line-height: 1.6; color: {INK2}; max-width: 760px">第四版。只有一块玻璃：所有状态都在屏幕顶部同一块原生玻璃胶囊里变形。它用自己的虚拟鼠标干活，你的鼠标永远是你的。冷色是常态，暖色只表示需要你。</p>
</div>
<div style="display: grid; grid-template-columns: 1fr 1fr; column-gap: 56px">
<div style="{col}">
<section>{h2('颜色')}<div style="display: grid; grid-template-columns: 1fr 1fr; gap: 14px 20px">{colors}</div></section>
<section>{h2('流光')}<div style="display: flex; flex-direction: column; gap: 14px">{light}</div></section>
<section>{h2('字')}<div style="display: flex; flex-direction: column; gap: 14px">{types}</div></section>
</div>
<div style="{col}">
<section>{h2('胶囊的形态')}{forms}</section>
<section>{h2('动效')}{motion}</section>
<section>{h2('按键')}{keys}</section>
</div>
</div>
</div>'''
page('Spec.dc.html', '规格', W, H, spec)
open('spec-preview.html', 'w', encoding='utf-8').write(f'<!doctype html><meta charset="utf-8"><body style="margin:0">{spec}<script>const r=document.body.firstElementChild;document.title=r.scrollHeight+" / "+r.clientHeight</script>')

index = {"v": 3, "createdOnFiles": {"v": 1, "at": "2026-12-20T15:30:00Z"}, "title": "Hammock 外壳界面与交互设计", "launch": {"view": "canvas"}, "pages": [],
  "boards": {
    "Summon.dc.html": {"x": 0, "y": 0, "w": 1280, "h": 800, "title": "召唤"},
    "Main.dc.html": {"x": 1360, "y": 0, "w": 1280, "h": 800, "title": "执行中"},
    "Confirm.dc.html": {"x": 2720, "y": 0, "w": 1280, "h": 800, "title": "等你确认"},
    "Done.dc.html": {"x": 4080, "y": 0, "w": 1280, "h": 800, "title": "做完了"},
    "Details.dc.html": {"x": 0, "y": 920, "w": 1283, "h": 803, "title": "放大细节"},
    "Spec.dc.html": {"x": 1363, "y": 920, "w": W, "h": H, "title": "规格"}},
  "order": ["Main.dc.html", "Summon.dc.html", "Confirm.dc.html", "Done.dc.html", "Details.dc.html", "Spec.dc.html"],
  "notes": {"t1": {"x": 0, "y": -300, "text": "Hammock 外壳，第四版：玻璃胶囊、虚拟鼠标和流光", "kind": "title1", "maxW": 5360},
            "where": {"x": 2723, "y": 920, "w": 420, "text": "会动的原型和 16 秒演示视频在仓库的 docs/ux/v4/ 里，完整的交互规格在 docs/UX.md。"}},
  "designSystems": []}
open('project/canvas.json', 'w', encoding='utf-8').write(json.dumps(index, ensure_ascii=False))
print('ok', sorted(os.listdir('project')))
