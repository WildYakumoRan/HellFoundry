from pathlib import Path
import os,shutil,subprocess,tempfile
def convert_blend(root,data):
    config=root/'blender-path.txt'
    choices=[root/'Blender/blender.exe']
    if config.exists():choices.insert(0,Path(config.read_text(encoding='utf-8-sig').strip().strip('"')))
    if shutil.which('blender'):choices.append(Path(shutil.which('blender')))
    choices.extend(sorted(Path(os.environ['ProgramFiles']).glob('Blender Foundation/Blender */blender.exe'),reverse=True))
    for drive in 'CDEFGH':
        for base in ('Steam','SteamLibrary','Program Files (x86)/Steam'):
            choices.append(Path(drive+':/')/base/'steamapps/common/Blender/blender.exe')
    exe=next((p for p in choices if p.name.lower()=='blender.exe' and p.is_file()),None)
    if not exe:raise ValueError('请在编辑器目录的 blender-path.txt 中填写 blender.exe 完整路径，或在 Blender 中导出 GLB 再导入。')
    with tempfile.TemporaryDirectory() as tmp:
        p=Path(tmp)
        (p/'scene.blend').write_bytes(data)
        expr="import bpy,os;bpy.ops.export_scene.gltf(filepath=os.path.abspath('scene.glb'),export_format='GLB',export_animations=True)"
        r=subprocess.run([exe,'--background','--factory-startup','--disable-autoexec',p/'scene.blend','--python-exit-code','1','--python-expr',expr],cwd=p,creationflags=subprocess.CREATE_NO_WINDOW,timeout=180,capture_output=True)
        if r.returncode or not (p/'scene.glb').exists():raise ValueError('Blender 转换失败，请打包外部资源并确认 glTF 导出插件可用')
        return (p/'scene.glb').read_bytes()
