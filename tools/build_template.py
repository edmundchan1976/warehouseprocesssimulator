import sys, json
from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
from openpyxl.worksheet.datavalidation import DataValidation
from openpyxl.formatting.rule import FormulaRule
from openpyxl.comments import Comment
from openpyxl.utils import get_column_letter as L

src, out, label = sys.argv[1:4]
data = json.load(open(src))
wb = Workbook()
NAVY='1F3A5F'; INPUT='FFF8DC'
hfont=Font(bold=True,color='FFFFFF'); hfill=PatternFill('solid',fgColor=NAVY)
thin=Side(style='thin',color='C9C7BE'); box=Border(left=thin,right=thin,top=thin,bottom=thin)
wrap=Alignment(wrap_text=True,vertical='top')

# ---------------- Start Here
ws=wb.active; ws.title='Start Here'
lines=[
 ('Warehouse simulation model template','T'),
 (f'This is the {label} copy. ' + ('It is filled in with a simple 6-step warehouse (receiving, putaway, storage, picking, packing, staging) where every step takes exactly 5 minutes and one pallet arrives every 5 minutes. Overwrite it with your own steps.' if label=='EXAMPLE' else 'It is empty. Fill in the yellow sheets.'),'P'),
 ('',''),
 ('How to use it','H'),
 ('1. Fill in Control (run length, number of runs, time unit).','P'),
 ('2. Processes: one row per step on your floor (a dock, a work area, a rack, a conveyor, a worker pool, a decision split).','P'),
 ('3. Flow: one row per arrow, "From" step to "To" step. This is how items move.','P'),
 ('4. Layout row / Layout column place each step on the floor picture. Row 0 is the top, column 0 is the left. The "Layout Map" sheet shows what you have placed as you type, so you can shape the floor (a U, an L, a straight line).','P'),
 ('5. Only if you use them: Phases and Schedule (arrivals that change over the day), Resources (shared equipment such as forklifts).','P'),
 ('6. Save the file. In the simulation tool, left panel > "Import a filled-in Excel template" and pick the file. The model appears on the canvas. Click Run simulation.','P'),
 ('7. When it has run, click "Download results workbook (Excel)". That file contains your inputs (same sheets as this template) plus the results, so next time you can edit the inputs and upload that same file again.','P'),
 ('8. "Download layout picture" saves the floor picture with each step\'s numbers (SVG or PNG).','P'),
 ('',''),
 ('What to put in each column of Processes','H'),
 ('Step ID: a short unique code with no spaces (RECV, PUT, PICK). Flow uses it. Step name is the label shown on the picture.','P'),
 ('Type: Entrance (where items arrive) | WorkStation (a step that takes time: receiving, putaway, picking, packing, a robot cell) | Buffer (a place items wait or are stored: dock queue, racking, staging) | Conveyor (a belt: capacity items, each takes the transit time) | DecisionPoint (splits flow by %) | Exit (optional end point that just counts items) | WorkerResource (a pool of people or vehicles that carry work).','P'),
 ('Time distribution + Param 1 / Param 2: Fixed = exactly Param 1. Exp = random with mean Param 1. Nor = normal, mean Param 1, standard deviation Param 2. Uni = anywhere between Param 1 and Param 2. Dis = a table in Param 1 written as "value:percent; value:percent", for example 3:50; 5:50. For an Entrance this is the time BETWEEN arrivals; for a WorkStation the working time; for a Conveyor the transit time; for a WorkerResource the time per task. All in the time unit on Control.','P'),
 ('Arrival pattern (Entrance only): Steady uses the distribution columns. Phased uses rows on the Phases sheet. Schedule uses rows on the Schedule sheet. Items per arrival = how many items come each time.','P'),
 ('Capacity: Buffer = how many items it can hold (a number, or Unlimited). Conveyor = how many items can be on the belt at once. Starting quantity = items already there at time 0. Track level over time = Yes to keep a level chart/series for that buffer.','P'),
 ('Worker (Step ID), Worker sets the time, Worker carries the output: link a WorkStation to a WorkerResource step. Other resources needed: "Forklift:1" (names must exist on Resources).','P'),
 ('Workers (count), Speed, Carry capacity: for WorkerResource rows. Speed is distance per time unit; distance comes from the Layout row/column spacing times "Distance per layout cell" on Control.','P'),
 ('Equipment / automation type: free text (for example "AS/RS shuttle", "AMR", "Sorter", "Manual"). It is a label on the picture and in the logs; it does not change the simulation by itself. To model automation, change that step\'s times, capacity or worker count.','P'),
 ('',''),
 ('Adding a new process or automation later','H'),
 ('New step: add a row on Processes (new Step ID, Type, times, Layout row/column). Then on Flow change the arrow that used to skip it: for example RECV > PUT becomes RECV > NEWSTEP and NEWSTEP > PUT.','P'),
 ('Automation example: put a Conveyor between Putaway and Storage (Type Conveyor, Fixed 2, Capacity 10), or change Picking from Nor 5 to Fixed 3 with Equipment type "Goods-to-person station", or add a second WorkStation and a DecisionPoint (50% / 50%) to run two parallel lines. Save a copy of the file for each scenario and compare the results workbooks.','P'),
 ('Rows beginning with # in the first column are ignored, so you can park an idea without deleting it.','P'),
 ('',''),
 ('If the upload is refused','H'),
 ('The tool lists every problem with the sheet name and row number. Common causes: a Step ID in Flow that is not on Processes, Decision-point percentages that do not add to 100, a distribution with a missing Param, a Step ID used twice. Nothing on the canvas changes until the file passes.','P'),
 ('Keep the sheet names and the column headings exactly as they are. You may add your own extra sheets and columns to the right; they are ignored.','P'),
]
ws.column_dimensions['A'].width=140
for i,(t,k) in enumerate(lines,1):
    c=ws.cell(row=i,column=1,value=t); c.alignment=wrap
    if k=='T': c.font=Font(bold=True,size=18,color=NAVY)
    elif k=='H': c.font=Font(bold=True,size=12,color=NAVY)
ws.sheet_view.showGridLines=False

def table(name, rows, widths, tabcolor='E0A800', hints=None, nrows=200):
    s=wb.create_sheet(name); s.sheet_properties.tabColor=tabcolor
    for r,row in enumerate(rows,1):
        for c,v in enumerate(row,1):
            cell=s.cell(row=r,column=c,value=v if v!='' else None)
            if r==1: cell.font=hfont; cell.fill=hfill; cell.alignment=Alignment(wrap_text=True,vertical='center'); 
            else: cell.fill=PatternFill('solid',fgColor=INPUT); cell.border=box
    for r in range(len(rows)+1, 61):
        for c in range(1,len(rows[0])+1):
            cell=s.cell(row=r,column=c); cell.fill=PatternFill('solid',fgColor=INPUT); cell.border=box
    for i,w in enumerate(widths,1): s.column_dimensions[L(i)].width=w
    s.row_dimensions[1].height=34; s.freeze_panes='A2'
    for h,t in (hints or {}).items():
        idx=rows[0].index(h)+1; s.cell(row=1,column=idx).comment=Comment(t,'Template',width=320,height=140)
    return s
def dv(s,col,formula,last=200):
    d=DataValidation(type='list',formula1=formula,allow_blank=True,showErrorMessage=True,errorTitle='Pick from the list',error='Please choose one of the listed values.')
    s.add_data_validation(d); d.add(f'{col}2:{col}{last}')

# Control sheet
cs=wb.create_sheet('Control'); cs.sheet_properties.tabColor='E0A800'
for r,row in enumerate(data['Control'],1):
    for c,v in enumerate(row,1):
        cell=cs.cell(row=r,column=c,value=v if v!='' else None); cell.alignment=wrap
        if r==1: cell.font=hfont; cell.fill=hfill
        elif c==2: cell.fill=PatternFill('solid',fgColor=INPUT); cell.border=box
        elif c==1: cell.font=Font(bold=True)
cs.column_dimensions['A'].width=28; cs.column_dimensions['B'].width=22; cs.column_dimensions['C'].width=95
d=DataValidation(type='list',formula1='"seconds,minutes,hours,days"',allow_blank=False); cs.add_data_validation(d); d.add('B6')
d=DataValidation(type='list',formula1='"m,ft"',allow_blank=False); cs.add_data_validation(d); d.add('B7')

P=data['Processes']
ps=table('Processes',P,[11,24,16,9,9,13,12,10,12,10,12,11,11,14,11,11,22,10,12,10,26,30],hints={
 'Step ID':'Short unique code, no spaces. Used by the Flow sheet.',
 'Type':'Entrance, WorkStation, Buffer, Conveyor, DecisionPoint, Exit or WorkerResource.',
 'Layout row':'Floor position. Row 0 = top.','Layout column':'Floor position. Column 0 = left.',
 'Time distribution':'Fixed, Exp, Nor, Uni or Dis. Entrance: time between arrivals. WorkStation: working time. Conveyor: transit time. WorkerResource: time per task.',
 'Param 1':'Fixed: the time. Exp: mean. Nor: mean. Uni: minimum. Dis: pairs like 3:50; 5:50',
 'Param 2':'Nor: standard deviation. Uni: maximum.',
 'Capacity':'Buffer: number or Unlimited. Conveyor: items on the belt at once.',
 'Equipment / automation type':'Free-text label (e.g. AMR, AS/RS, Sorter, Manual). Descriptive only.'})
dv(ps,'C','"Entrance,WorkStation,Buffer,Conveyor,DecisionPoint,Exit,WorkerResource"')
dv(ps,'F','"Fixed,Exp,Nor,Uni,Dis"'); dv(ps,'I','"Steady,Phased,Schedule"')
for col in 'MNO': dv(ps,col,'"Yes,No"')
fs=table('Flow',data['Flow'],[16,16,12,11,12,40],hints={'Items per move':'Buffer: items released together. WorkStation: items produced per cycle.','Routing %':'Only for rows whose From is a DecisionPoint. All rows from one decision point must add to 100.','Instant hand-off':'Only for rows whose From is a WorkerResource.'})
dv(fs,'E','"Yes,No"')
table('Phases',data['Phases'],[18,10,10,14,12,10,12])
table('Schedule',data['Schedule'],[18,10,10])
table('Resources',data['Resources'],[24,10])

# Layout map (live)
lm=wb.create_sheet('Layout Map',1); lm.sheet_properties.tabColor='1D9E75'
lm['A1']='Layout Map (fills in by itself from Processes: Layout row / column). Rows run down, columns run across.'; lm['A1'].font=Font(bold=True,color=NAVY)
NC=14; NR=12
lm.cell(row=2,column=1,value='row \\ col').font=Font(italic=True,color='888780')
for c in range(NC):
    cell=lm.cell(row=2,column=c+2,value=c); cell.font=hfont; cell.fill=hfill; cell.alignment=Alignment(horizontal='center'); lm.column_dimensions[L(c+2)].width=17
lm.column_dimensions['A'].width=10
for r in range(NR):
    cell=lm.cell(row=r+3,column=1,value=r); cell.font=hfont; cell.fill=hfill; cell.alignment=Alignment(horizontal='center'); lm.row_dimensions[r+3].height=34
    for c in range(NC):
        colL=L(c+2)
        f=(f'=IF(SUMPRODUCT((Processes!$D$2:$D$200<>"")*(Processes!$D$2:$D$200=$A{r+3})*(Processes!$E$2:$E$200={colL}$2)*(ROW(Processes!$D$2:$D$200)-1))=0,"",'
           f'INDEX(Processes!$B$2:$B$200,SUMPRODUCT((Processes!$D$2:$D$200<>"")*(Processes!$D$2:$D$200=$A{r+3})*(Processes!$E$2:$E$200={colL}$2)*(ROW(Processes!$D$2:$D$200)-1))))')
        cell=lm.cell(row=r+3,column=c+2,value=f); cell.alignment=Alignment(wrap_text=True,vertical='center',horizontal='center'); cell.border=box
rng=f'B3:{L(NC+1)}{NR+2}'
lm.conditional_formatting.add(rng,FormulaRule(formula=['LEN(B3)>0'],fill=PatternFill('solid',bgColor='CDEBDD',fgColor='CDEBDD'),font=Font(bold=True,color='085041')))
lm.cell(row=NR+4,column=1,value='Two steps on the same row/column square will show only one name here; give each step its own square.').font=Font(italic=True,color='888780')

wb._sheets=[wb['Start Here'],wb['Control'],wb['Processes'],wb['Flow'],wb['Layout Map'],wb['Phases'],wb['Schedule'],wb['Resources']]
wb.save(out)
print('wrote',out)
