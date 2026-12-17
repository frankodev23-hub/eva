"""Render anonymous, read-only aggregates from the EVA 2.0.4 review."""
from pathlib import Path
import json
import sys
from openpyxl import Workbook, load_workbook
from openpyxl.styles import Font, PatternFill, Alignment
from openpyxl.utils import get_column_letter
from openpyxl.formatting.rule import ColorScaleRule

def read(key):
    return json.loads(Path(__file__).with_name(f'eva-204-{key}.json').read_text(encoding='utf8'))

m,s=read('coverage'),read('sensitivity')
w=Workbook()
w.remove(w.active)
def sheet(name,subtitle,heads,rows,widths):
    ws=w.create_sheet(name)
    ws.sheet_view.showGridLines=False
    for i,(title,color) in enumerate([('EVA SCORE     /     2.0.4     •     '+name.upper(),'142E48'),(subtitle,'19685E')],1):
        ws.merge_cells(start_row=i,start_column=1,end_row=i,end_column=len(heads))
        c=ws.cell(i,1,title)
        c.fill=PatternFill('solid',fgColor=color)
        c.font=Font(name='Calibri',size=14 if i==1 else 11,bold=i==1,color='FFFFFF')
        c.alignment=Alignment(vertical='center',indent=1,wrap_text=True)
        ws.row_dimensions[i].height=34
    ws.append(heads)
    for row in rows:
        ws.append(row)
    for i,width in enumerate(widths,1):
        ws.column_dimensions[get_column_letter(i)].width=width
    for row in ws.iter_rows(min_row=3):
        for c in row:
            if c.row==3:
                c.fill=PatternFill('solid',fgColor='D4E8EF')
                c.font=Font(bold=True,color='102C47')
                c.alignment=Alignment(vertical='center',wrap_text=True)
            elif c.row%2==0:
                c.fill=PatternFill('solid',fgColor='F0F6F9')
    ws.row_dimensions[3].height=35
    ws.auto_filter.ref=f'A3:{get_column_letter(len(heads))}{ws.max_row}'
    ws.freeze_panes='B4'
    return ws

causes=['Sin actividad acreditada','Inactivo','Muestra insuficiente','Cero pendiente','Cruce no verificado','Saldo pendiente','Integral simulable']
names=dict(zip(['no_activity','inactive','insufficient','zero_pending','conflict','balance_pending','provisional'],causes))
overview=[[names[r['reason']],r['n'],r['commercial'],r['settled'],r['behavior'],r['history'],r['provisional'],r['queued']] for r in m['reasons']]
overview.append(['Total']+[sum(r[j] for r in overview) for j in range(1,8)])
assert overview[-1][1:]==[4632,1985,2018,2001,1719,996,902]
sheet('Cobertura','CAD   •   16 dic 2026, 16:28 ET   •   Los motivos son excluyentes. Las columnas se superponen. El modelo integral es una simulación.',
 ['Motivo integral','Fichas','Comercial','3 liquidaciones','Pagos','Histórico financiero','Provisional visible','Cola v2'],overview,[30,13,15,17,14,18,19,14])
alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
code=m['anonymous']
rows=[]
for i in range(0,len(code),2):
    a,b=map(alphabet.index,code[i:i+2])
    rows.append([f'F{i//2+1:04d}',causes[b%8]]+[int(bool(a&mask)) for mask in (1,32,4,2,16,8)]+[int(bool(b&mask)) for mask in (8,16)])
assert len(rows)==4632 and [sum(r[j] for r in rows) for j in range(2,10)]==[1985,2018,2001,1719,996,657,902,708]
sheet('Fichas','Orden aleatorio sin identificadores empresariales. Cada 1 indica presencia, cada 0 ausencia del indicador. Las columnas no contienen puntuaciones.',
 ['Ficha','Motivo integral','Comercial','3 liquidaciones','Pagos','Historia','Provisional visible','Integral simulada','En cola','Grupo 708'],rows,[14,30,14,16,12,12,16,16,12,13])
groups={'all':'Todos','cod':'Solo COD','split':'Pagos parciales','cod_split':'COD con parciales','regular':'Regulares','recurrent':'Recurrentes'}
stats=[[groups[r[0]],*r[1:]] for r in s['distribution']]
assert len(stats)==54 and all(sum(r[6:14])==r[3] for r in stats)
ws=sheet('Sensibilidad','Cada grupo contiene nueve escenarios sobre las mismas liquidaciones. Los intervalos excluyen el extremo superior. La prueba temporal reserva el último día de liquidación.',
 ['Grupo','Puntos por día','Semivida','Clientes','Media','Mediana','<40','40 a <50','50 a <60','60 a <70','70 a <80','80 a <90','90 a <100','100','Prueba temporal','Brecha','AUC'],stats,[23,13,12,12,12,12]+[12]*8+[14,11,12])
for c in ws['Q'][3:]:
    c.number_format='0.0000'
for base in range(4,58,9):
    ws.conditional_formatting.add(f'Q{base}:Q{base+8}',ColorScaleRule(start_type='min',start_color='F5E3CC',end_type='max',end_color='85CEB9'))
examples=[[f'Caso {i}', 'Sí' if r['cod'] else 'No','Sí' if r['partials'] else 'No',r['n'],r['days'],r['misses'],*r['results']] for i,r in enumerate(s['examples'],1)]
sheet('Casos','Ejemplos reales anónimos de la muestra. Cada escenario muestra penalización diaria / semivida. Los promedios de días se refieren a la liquidación completa.',
 ['Referencia','Solo COD','Parciales','Facturas','Días medios','Fuera de margen']+s['examples_order'].split(','),examples,[16,13,13,13,14,15]+[11]*9)
sheet('Seguimiento','Grupo de 708 en dos cortes ET. No sumar cortes. La observación de cero requiere confirmación independiente.',
 ['Hora ET','Saldo previo','Saldo posterior','Clientes','Con abiertas','Importe coincidente','Emisión del día','Tres saldos cero'],[[cut,'Cero' if r['prior_sign']=='0' else 'Positivo','Cero' if r['current_sign']=='0' else 'Positivo',r['customers'],r['with_open'],r['matches'],r['with_issues_today'],r['triple_zero']] for cut,key in [('16:26','cohort'),('16:31','followup')] for r in read(key)],[13,18,19,13,16,19,18,17])
sheet('Definiciones','Las métricas de pagos describen comportamiento. No constituyen autorización de crédito.',
 ['Indicador','Interpretación'],[
 ['Pagos','Al menos tres liquidaciones completas verificadas con plazo de factura reconocido.'],
 ['Comercial e historia','Existe al menos un snapshot puntuado de ese modelo.'],
 ['Provisional visible','Puntaje v2 legible bajo los requisitos del corte de producción.'],
 ['Integral simulada','Exposición positiva consistente, muestra y cobertura suficientes. No está publicada.'],
 ['Solo COD','Todas las facturas de la muestra reconocida del cliente corresponden a COD.'],
 ['Parciales','Hay al menos una factura con abonos verificados en días distintos.'],
 ['Regulares','Hasta el 10 % de las liquidaciones fuera del margen.'],
 ['Recurrentes','Al menos dos fuera del margen y al menos la mitad de las facturas.'],
 ['Prueba temporal','Se excluye el último día de liquidación y se exigen tres liquidaciones previas.'],
 ['Brecha','Media previa de clientes sin retraso final menos la de clientes con algún retraso final.'],
 ['AUC','Probabilidad de ordenar mejor a quien cumple en la última fecha. Los empates valen la mitad.'],
 ['Alcance','Validación retrospectiva interna sobre liquidaciones completas. No predice impagos abiertos.']
 ],[26,108])
out=Path(sys.argv[1])
w.save(out)
r=load_workbook(out,read_only=True)
assert r['Fichas'].max_row==4635 and r['Sensibilidad'].max_row==57
r.close()
