"""Find game assets independently of the portable editor's location."""
import sys
from pathlib import Path

def locate(root):
    config=root/'game-path.txt'
    for name in ('projects','exports'):
        (root/name).mkdir(exist_ok=True)
    def valid(p):
        return (p/'data'/'bundles.nxa').is_file()
    if config.is_file():
        p=Path(config.read_text(encoding='utf-8-sig').strip())
        if valid(p):return p/'data'
    for p in [root,*root.parents]:
        if valid(p):return p/'data'
    if '--quiet' in sys.argv:raise SystemExit('Missing game-path.txt or data/bundles.nxa')
    import tkinter as tk
    from tkinter import filedialog,messagebox
    dialog=tk.Tk()
    dialog.withdraw()
    while True:
        path=filedialog.askdirectory(title='请选择 Helldivers 2 游戏目录（包含 data 文件夹）',parent=dialog)
        if not path:raise SystemExit
        p=Path(path)
        if p.name.lower()=='data':p=p.parent
        if valid(p):
            config.write_text(str(p),encoding='utf-8')
            dialog.destroy()
            return p/'data'
        messagebox.showerror('Foundry','未找到 data/bundles.nxa，请重新选择游戏目录。')
