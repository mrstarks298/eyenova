"""Validate the original editor's document without trusting imported HTML."""
from html import escape
from html.parser import HTMLParser
import math
import re


class NotesHTML(HTMLParser):
    tags = {'div', 'span', 'p', 'br', 'b', 'strong', 'i', 'em', 'u'}
    classes = {'tform', 'lab', 'wide', 'f', 'gap', 'tag', 'section-group'}

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.output, self.stack, self.hidden = [], [], 0

    def handle_starttag(self, tag, attrs):
        if tag in {'script', 'style', 'iframe', 'object'}:
            self.hidden += 1
            return
        if self.hidden or tag not in self.tags:
            return
        attrs = dict(attrs)
        safe = []
        classes = [c for c in attrs.get('class', '').split() if c in self.classes]
        if classes:
            safe.append('class="' + ' '.join(classes) + '"')
        if 'f' in classes:
            safe.append('contenteditable="true"')
        styles = []
        for declaration in attrs.get('style', '').split(';'):
            key, _, value = declaration.partition(':')
            if key.strip() == 'min-height' and re.fullmatch(r'\s*\d{1,3}px\s*', value):
                styles.append('min-height:' + value.strip())
            if key.strip() == 'grid-row' and value.strip() == 'span 2':
                styles.append('grid-row:span 2')
        if styles:
            safe.append('style="' + ';'.join(styles) + '"')
        section = attrs.get('data-section', '')
        if section in {'complaints','systemic','ocular_surgery','va','sle','acceptance','fundus','impression','rx'}:
            safe.append('data-section="' + section + '"')
        field = attrs.get('data-field', '')
        if field in {'complaints','systemic','ocular_surgery','va_od','va_os','sle_od','sle_os','acceptance_od','acceptance_os','fundus_od','fundus_os','impression','rx'}:
            safe.append('data-field="' + field + '"')
        self.output.append('<' + tag + (' ' + ' '.join(safe) if safe else '') + '>')
        if tag != 'br':
            self.stack.append(tag)

    def handle_endtag(self, tag):
        if tag in {'script', 'style', 'iframe', 'object'} and self.hidden:
            self.hidden -= 1
            return
        if self.hidden or tag not in self.stack:
            return
        while self.stack:
            current = self.stack.pop()
            self.output.append('</' + current + '>')
            if current == tag:
                break

    def handle_data(self, data):
        if not self.hidden:
            self.output.append(escape(data))

    def clean(self, value):
        self.feed(value)
        while self.stack:
            self.output.append('</' + self.stack.pop() + '>')
        return ''.join(self.output)


def finite(value, minimum, maximum):
    return (not isinstance(value, bool) and isinstance(value, (int, float))
            and math.isfinite(value) and minimum <= value <= maximum)


def clean_document(data):
    if not isinstance(data, dict) or data.get('app') != 'eyenova_prescription_main':
        raise ValueError('Choose an EyeNova prescription document.')
    fields = data.get('fields')
    if not isinstance(fields, dict):
        raise ValueError('Invalid patient header fields.')
    result = {'app': data['app'], 'version': 3, 'fields': {}, 'pages': []}
    for key in ['f_name','f_date','f_age','f_address','f_ref']:
        value = fields.get(key, '')
        if not isinstance(value, str) or len(value) > 1000:
            raise ValueError('Patient header fields must be text up to 1,000 characters.')
        result['fields'][key] = value
    pages = data.get('pages')
    if not isinstance(pages, list) or not 1 <= len(pages) <= 20:
        raise ValueError('A prescription needs between 1 and 20 pages.')
    points = 0
    for page in pages:
        if not isinstance(page, dict) or not isinstance(page.get('typed'), str) or len(page['typed']) > 200000:
            raise ValueError('Invalid or oversized prescription notes.')
        strokes = page.get('strokes', [])
        if not isinstance(strokes, list) or len(strokes) > 5000:
            raise ValueError('Invalid pen strokes.')
        clean_strokes = []
        for stroke in strokes:
            if not isinstance(stroke, dict) or not finite(stroke.get('w'), .1, 80):
                raise ValueError('Invalid pen width.')
            if not isinstance(stroke.get('c'), str) or not re.fullmatch(r'#[a-fA-F0-9]{3}(?:[a-fA-F0-9]{3})?', stroke['c']):
                raise ValueError('Invalid pen colour.')
            coordinates = stroke.get('p')
            if not isinstance(coordinates, list) or not coordinates:
                raise ValueError('Invalid stroke coordinates.')
            points += len(coordinates)
            if points > 100000:
                raise ValueError('Too many pen points. Save a separate prescription.')
            for point in coordinates:
                if (not isinstance(point, list) or len(point) != 3 or not finite(point[0], 0, 1)
                        or not finite(point[1], 0, 5) or not finite(point[2], 0, 1)):
                    raise ValueError('Invalid stroke coordinates.')
            clean_strokes.append({'c': stroke['c'], 'w': stroke['w'], 'p': coordinates})
        result['pages'].append({'typed': NotesHTML().clean(page['typed']), 'strokes': clean_strokes})
    return result


def rx_lines(value):
    """Same line separation as the mentor's staff dispensing screen."""
    lines = []
    for line in re.split(r'\r?\n', value or ''):
        for part in re.split(r'\s*[,;]\s*(?=[A-Za-z][\w. ]*\s+[-–]\s+)', line):
            part = part.strip()
            if not part or re.match(r'^[-•*]|^review\b|^advice\s*:', part, re.I):
                continue
            split = re.split(r'\s+[-–:]\s+', part)
            lines.append({'name': split[0].strip(), 'dose': ' - '.join(split[1:]).strip()})
    return lines
