"""Context weights and disease priors ported from the mentor HTML, after doctor confirmation."""
import re
from diagnosis import norm, recognize, doctor_mappings

PRIOR = {'acute conjunctivitis': 1.3,
 'chronic conjunctivitis': 1.2,
 'dry eye syndrome': 1.3,
 'blepharitis/meibomitis': 1.3,
 'pterygium/pinguecula': 1.3,
 'acquired cataract': 1.3,
 'chalazion/hordeolum': 1.3,
 'corneal abrasion': 1.2,
 'bacterial keratitis': 1.2,
 'corneal and conjunctival foreign bodies': 1.2,
 'subconjunctival hemorrhage': 1.2,
 'diabetic retinopathy': 1.2,
 'primary open-angle glaucoma': 1.2,
 'acute angle closure glaucoma': 1.2,
 'anterior uveitis (iritis/iridocyclitis)': 1.2,
 'superficial punctate keratopathy': 1.1,
 'refractive error': 1.3,
 'trauma': 0.3,
 'corneal irregularity': 0.5,
 'corneal abnormality': 0.5,
 'corneal lesion': 0.5,
 'macular disease': 0.6,
 'chronic retinal disease': 0.6,
 'nonphysiologic': 0.4,
 'pharmacologic': 0.5,
 'corneal pathology': 0.5,
 'other': 0.4,
 'cardiac': 0.5,
 'renal': 0.5}


def facets(text):
    lateral = ('Binocular' if re.search(r'\b(both eyes?|bilateral|bilaterally|b/l)\b',text,re.I) or re.search(r'\b(OU|BE)\b',text)
               else 'Monocular' if re.search(r'\b(right eye|left eye|one eye|unilateral|rt eye|lt eye)\b',text,re.I) or re.search(r'\b(RE|LE|OD|OS)\b',text) else '')
    if re.search(r'\b(transient|comes and goes|on and off|episodic|intermittent)\b',text,re.I):
        onset = 'Transient'
    elif re.search(r'\b(sudden|suddenly|acute|overnight|since (this )?(morning|yesterday|today|last night)|\d+\s*(hours?|hrs?|days?)|few days)\b',text,re.I):
        onset = 'Acute'
    elif re.search(r'\b(gradual|gradually|slow|slowly|progressive|chronic|\d+\s*(months?|years?|yrs?)|long standing)\b',text,re.I):
        onset = 'Chronic'
    else:
        onset = ''
    pain = ('Painless' if re.search(r'\b(painless|no pain|without pain|not painful|pain ?free)\b',text,re.I)
            else 'Painful' if re.search(r'\b(pain|painful|ache|aching|hurts)\b',text,re.I) else '')
    return lateral, onset, pain


def context(value):
    value = value.lower()
    lateral = 'Monocular' if 'one eye' in value else 'Binocular' if 'both eyes' in value else ''
    onset = ('Acute/Transient' if 'sudden or comes and goes' in value else 'Acute' if 'sudden' in value
             else 'Transient' if 'comes and goes' in value else 'Chronic' if 'gradual' in value else '')
    pain = 'Painless' if 'painless' in value else 'Painful' if 'painful' in value else ''
    tier = 8 if 'more common' in value else 4 if 'less common' in value else 2 if 'rare' in value else 6
    return lateral, onset, pain, tier


def suggest_mentor(text, chief, doctor_id, dataset, confirmed_symptoms, confirmed_risks):
    mentions = recognize(text,dataset)
    selected = {norm(s) for s in confirmed_symptoms} & {s['id'] for s in mentions['symptoms']}
    risks = {norm(s) for s in confirmed_risks} & {s['id'] for s in mentions['risk_factors']}
    if not selected and not risks:
        return []
    lateral, onset, pain = facets(chief)
    best, catalog, risk_rows = {}, {}, {}
    trauma = any(re.search(r'injury|trauma',risk,re.I) for risk in risks)
    for row in dataset['rows']:
        key = norm(row['diagnosis']); catalog[key] = row['diagnosis']
        symptom, risk = norm(row.get('symptom','')), norm(row.get('risk_factor',''))
        try:
            rank = max(1,int(row.get('rank') or 1))
        except (TypeError, ValueError):
            rank = 1
        if symptom in selected:
            value = str(row.get('context',''))
            lat, ons, painful, tier = context(value)
            if re.search(r'traum|injur',value,re.I) and not trauma:
                continue
            if lateral and lat and lateral != lat:
                continue
            if onset and ons and not (onset == ons or (ons == 'Acute/Transient' and onset in ('Acute','Transient'))):
                continue
            if pain and painful and pain != painful:
                continue
            weight = max(.5,tier-.25*(rank-1))
            best[(symptom,key)] = max(weight,best.get((symptom,key),0))
        if risk in risks:
            previous = risk_rows.get((risk,key))
            weight = max(1,6-rank)
            if previous is None or weight > previous[0]:
                risk_rows[(risk,key)] = (weight,str(row.get('add_without_symptom','')).upper() == 'Y')
    scores, matched, boosted = {}, {}, {}
    for (symptom,key), weight in best.items():
        scores[key] = scores.get(key,0) + weight * PRIOR.get(key,1)
        matched.setdefault(key,set()).add(symptom)
    for (risk,key), (weight,add) in risk_rows.items():
        if key not in scores and add and selected:
            scores[key] = 0
        if key in scores:
            scores[key] += weight*2
            boosted.setdefault(key,set()).add(risk)
    dominant = {risk for risk in risks if re.search(r'injury|trauma|welding',risk,re.I)}
    if dominant:
        for key in scores:
            if not dominant & boosted.get(key,set()):
                scores[key] *= .5
    rx_names = {norm(row['diagnosis']) for row in doctor_mappings(doctor_id) if row.get('medicines','').strip()}
    ranked = sorted(scores,key=lambda key:(-scores[key],catalog[key].lower()))[:10]
    return [{'diagnosis':catalog[key],'score':round(scores[key],3),'matched_symptoms':sorted(matched.get(key,set())),
             'matched_risks':sorted(boosted.get(key,set())),'has_rx':key in rx_names} for key in ranked]
