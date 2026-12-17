"""Per-doctor prescription stationery. Coordinates are percentages of an A4 page."""
import base64
import binascii
import math
from copy import deepcopy

SECTIONS = ['complaints', 'systemic', 'ocular_surgery', 'va', 'sle', 'acceptance', 'fundus', 'impression', 'rx']
DEFAULT_LAYOUT = {
    'logo': {'top': 4, 'left': 4, 'width': 16, 'height': 12},
    'header': {'top': 4, 'left': 22, 'width': 73, 'height': 12},
    'patient': {'top': 18, 'left': 5, 'width': 90, 'height': 7},
    'notes': {'top': 27, 'left': 5, 'width': 90, 'height': 62},
    'footer': {'top': 92, 'left': 5, 'width': 90, 'height': 5},
}
TEXT_LIMITS = {'hospital_name': 200, 'address': 1000, 'phone': 200, 'doctor_name': 200,
               'qualifications': 300, 'registration_number': 100, 'footer_text': 1000}


def defaults(doctor_name=''):
    return {**{key: '' for key in TEXT_LIMITS}, 'doctor_name': doctor_name, 'logo_data_url': '',
            'layout': deepcopy(DEFAULT_LAYOUT), 'section_order': SECTIONS.copy()}


def validate_template(data):
    if not isinstance(data, dict):
        raise ValueError('Expected hospital details and a layout.')
    result = {}
    for key, limit in TEXT_LIMITS.items():
        value = data.get(key, '')
        if not isinstance(value, str) or len(value) > limit:
            raise ValueError(f'{key.replace("_", " ").title()} must be text up to {limit} characters.')
        result[key] = value.strip()
    logo = data.get('logo_data_url', '')
    if not isinstance(logo, str) or len(logo) > 2_800_000:
        raise ValueError('Logo must be a JPG or PNG up to 2 MB.')
    if logo:
        prefix, separator, encoded = logo.partition(',')
        if not separator or prefix not in ('data:image/png;base64', 'data:image/jpeg;base64'):
            raise ValueError('Logo must be a JPG or PNG image.')
        try:
            raw = base64.b64decode(encoded, validate=True)
        except (ValueError, binascii.Error):
            raise ValueError('Logo contains invalid Base64 data.') from None
        signature = b'\x89PNG\r\n\x1a\n' if 'png' in prefix else b'\xff\xd8\xff'
        if not raw.startswith(signature) or len(raw) > 2_000_000:
            raise ValueError('Logo must be a valid JPG or PNG up to 2 MB.')
    result['logo_data_url'] = logo
    layout = data.get('layout')
    if not isinstance(layout, dict) or set(layout) != set(DEFAULT_LAYOUT):
        raise ValueError('Position all five layout blocks: logo, header, patient, notes and footer.')
    result['layout'] = {}
    for name, box in layout.items():
        if not isinstance(box, dict) or set(box) != {'top', 'left', 'width', 'height'}:
            raise ValueError(f'Invalid position for {name}.')
        if any(isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(v) for v in box.values()):
            raise ValueError(f'Use numeric percentages for {name}.')
        if (box['top'] < 0 or box['left'] < 0 or box['width'] < 5 or box['height'] < 3
                or box['top'] + box['height'] > 100 or box['left'] + box['width'] > 100):
            raise ValueError(f'{name.title()} must fit inside the page (minimum width 5%, height 3%).')
        result['layout'][name] = dict(box)
    items = list(layout.items())
    for index, (name, a) in enumerate(items):
        for other, b in items[index + 1:]:
            if (a['left'] < b['left'] + b['width'] and b['left'] < a['left'] + a['width']
                    and a['top'] < b['top'] + b['height'] and b['top'] < a['top'] + a['height']):
                raise ValueError(f'{name.title()} overlaps {other}. Move or resize those blocks.')
    order = data.get('section_order')
    if not isinstance(order, list) or len(order) != len(SECTIONS) or any(not isinstance(x, str) for x in order) or set(order) != set(SECTIONS):
        raise ValueError('Include each examination section exactly once.')
    result['section_order'] = order.copy()
    return result


def clean_pages(pages):
    if not isinstance(pages, list) or len(pages) > 19:
        raise ValueError('A prescription can contain up to 19 continuation pages.')
    result = []
    for page in pages:
        if not isinstance(page, dict) or not isinstance(page.get('text', ''), str) or len(page.get('text', '')) > 20000:
            raise ValueError('Each continuation page needs text up to 20,000 characters.')
        strokes = page.get('strokes', [])
        if not isinstance(strokes, list) or len(strokes) > 5000:
            raise ValueError('Invalid continuation page drawing.')
        for stroke in strokes:
            if not isinstance(stroke, dict) or not isinstance(stroke.get('pts'), list) or not stroke['pts']:
                raise ValueError('Invalid continuation page drawing.')
            size = stroke.get('size')
            if isinstance(size, bool) or not isinstance(size, (int, float)) or not math.isfinite(size) or not 0 < size <= 60:
                raise ValueError('Invalid pen size.')
            for point in stroke['pts']:
                if (not isinstance(point, list) or len(point) != 2 or any(isinstance(v, bool) or not isinstance(v, (int, float))
                        or not math.isfinite(v) or not 0 <= v <= 2000 for v in point)):
                    raise ValueError('Invalid pen coordinates.')
        result.append({'text': page.get('text', ''), 'strokes': strokes})
    return result
