"""Run with Python 3; no media, GUI or installed graphics module required."""
import ast
import concurrent.futures
import pathlib
import tempfile

source = pathlib.Path(__file__).parent / 'alperna-engine' / 'render-from-app.py'
tree = ast.parse(source.read_text())
function = next(node for node in tree.body if isinstance(node, ast.FunctionDef) and node.name == 'subtitle')

def legacy(segment, number, folder):
    # Reproduce old graphics.py's reused loop variable / repeated filename.
    if not segment.get('place'):
        return None
    name = 'text-007.ass'
    (folder / name).write_text('Dialogue: 4,0:00:00.25,0:00:06.05,Place,,0,0,0,,' + segment['place'] + '\n')
    return name

scope = {'legacy_subtitle': legacy}
exec(compile(ast.Module(body=[function], type_ignores=[]), str(source), 'exec'), scope)
subtitle = scope['subtitle']
with tempfile.TemporaryDirectory() as temp:
    root = pathlib.Path(temp)
    def render(number):
        name = subtitle({'place': str(number), 'placeUntil': 2.5}, number, root)
        text = (root / name).read_text()
        assert text.endswith(',' + str(number) + '\n')
        assert '0:00:02.50,Place' in text
        return name
    with concurrent.futures.ThreadPoolExecutor(8) as pool:
        names = list(pool.map(render, range(50)))
    assert len(set(names)) == 50
    assert subtitle({}, 99, root) is None
    name = subtitle({'place': 'hidden', 'placeUntil': .1}, 100, root)
    assert not (root / name).read_text().strip()
print('PASS renderer adapter: isolated concurrent subtitle paths and caption coverage limit. Legacy renderer simulated.')
