// Sensors and switches. `param` is the PCLink runtime name used in the setup card; `live` maps to Live data.
const S = {
  rpm:  {type:'sensor', label:'Engine Speed', unit:'RPM', min:0, max:9000, step:50, value:900, param:'Engine Speed', live:'rpm'},
  map:  {type:'sensor', label:'MAP', unit:'kPa', min:0, max:300, step:1, value:35, param:'MAP', live:'map'},
  ect:  {type:'sensor', label:'Coolant Temp (ECT)', unit:'°C', min:-20, max:130, step:1, value:80, param:'ECT', live:'ect'},
  iat:  {type:'sensor', label:'Intake Air Temp (IAT)', unit:'°C', min:-20, max:100, step:1, value:30, param:'IAT', live:'iat'},
  tps:  {type:'sensor', label:'Throttle (TPS)', unit:'%', min:0, max:100, step:1, value:0, param:'TP (Main)', live:'tps'},
  tps2: {type:'sensor', label:'Throttle sensor 2', unit:'%', min:0, max:100, step:1, value:0, param:'TP (Sub)'},
  speed:{type:'sensor', label:'Vehicle Speed', unit:'km/h', min:0, max:250, step:1, value:0, param:'Driven Wheel Speed', live:'speed'},
  fp:   {type:'sensor', label:'Fuel Pressure', unit:'kPa', min:0, max:600, step:5, value:300, param:'Fuel Pressure', live:'fuel_press'},
  lam:  {type:'sensor', label:'Lambda', unit:'λ', min:0.6, max:1.5, step:0.01, value:1.0, param:'Lambda 1', live:'lambda'},
  running:{type:'switch', label:'Engine Running', param:'Engine Run Status'},
  ac:   {type:'switch', label:'A/C Request', param:'A/C Request Switch'},
  wb:   {type:'switch', label:'Wideband Ready', param:'Lambda 1 Status'},
  clutch:{type:'switch', label:'Clutch Pressed', param:'Clutch Switch (DI)'},
  btn:  {type:'switch', label:'Spray Button', param:'Digital Input (button)'},
  tank: {type:'switch', label:'Meth Tank Low', param:'Tank Level Switch (DI)'},
};
const inp = (...keys) => keys.map(k => ({id:k, ...S[k]}));
const step = (set, expect, hold) => ({set, expect, hold});

const LEVELS = [
 // ---------- World 1: Switch School ----------
 {id:'shift', world:'Switch School', title:'Shift Light', par:1, palette:{CMP:1},
  story:'Your first job: a shift light that tells you when to grab the next gear.',
  goal:'Light the LED when Engine Speed is <b>above 7000 RPM</b>.',
  why:'A Compare block turns a number (RPM) into yes/no. Every Link output starts with one of these.',
  hint:'Add a Compare, wire Engine Speed into it, set it to “&gt; 7000”, then wire it to the LED.',
  inputs:inp('rpm'), output:{label:'Shift Light', param:'Aux 5'},
  tests:[{name:'Cruising', steps:[step({rpm:3000},false)]},{name:'Close but not yet', steps:[step({rpm:6900},false)]},{name:'Shift!', steps:[step({rpm:7100},true)]}]},

 {id:'fan', world:'Switch School', title:'Radiator Fan', par:2, palette:{CMP:1, AND:1},
  story:'Fans should only run when the engine is hot AND running, or they flatten the battery.',
  goal:'Fan ON when <b>ECT &gt; 95°C AND Engine Running</b>.',
  why:'AND means every input must be on. In PCLink this is Switch Logic “Cond 1 AND 2”.',
  hint:'Compare ECT &gt; 95, then AND it with the Engine Running switch.',
  inputs:inp('ect','running'), output:{label:'Fan Relay', param:'Aux 3'},
  tests:[{name:'Hot + running', steps:[step({ect:100,running:true},true)]},{name:'Hot, key off', steps:[step({ect:100,running:false},false)]},{name:'Warm', steps:[step({ect:85,running:true},false)]}]},

 {id:'ac', world:'Switch School', title:'A/C Fan Assist', par:2, palette:{CMP:1, OR:1},
  story:'The A/C condenser sits in front of the radiator, so the fan should also run whenever the A/C is on.',
  goal:'Fan ON when <b>ECT &gt; 95°C OR A/C Request</b>.',
  why:'OR means any input can turn it on. PCLink: “Cond 1 OR 2”.',
  hint:'Compare ECT &gt; 95, then OR it with A/C Request.',
  inputs:inp('ect','ac'), output:{label:'Fan Relay', param:'Aux 3'},
  tests:[{name:'Hot only', steps:[step({ect:100,ac:false},true)]},{name:'A/C only', steps:[step({ect:70,ac:true},true)]},{name:'Neither', steps:[step({ect:70,ac:false},false)]}]},

 {id:'wbwarn', world:'Switch School', title:'Wideband Warning', par:2, palette:{NOT:1, AND:1},
  story:'Tuning blind is how engines die. Warn the driver if the wideband isn\'t ready while the engine runs.',
  goal:'Warning ON when <b>Engine Running AND Wideband is NOT ready</b>.',
  why:'NOT flips on/off. PCLink has no NOT block: you flip the condition instead (= becomes /=, &gt; becomes &lt;=).',
  hint:'NOT the Wideband Ready switch, then AND it with Engine Running.',
  inputs:inp('running','wb'), output:{label:'Warning Light', param:'Aux 6'},
  tests:[{name:'Running, sensor ready', steps:[step({running:true,wb:true},false)]},{name:'Running, sensor cold', steps:[step({running:true,wb:false},true)]},{name:'Key off', steps:[step({running:false,wb:false},false)]}]},

 // ---------- World 2: Real Systems ----------
 {id:'launch', world:'Real Systems', title:'Launch Control Arming', par:3, palette:{CMP:2, AND:1},
  story:'Launch control should only arm when you\'re stopped, clutch in, throttle pinned.',
  goal:'Arm when <b>Clutch Pressed AND Speed &lt; 5 km/h AND TPS &gt; 80%</b>.',
  why:'PCLink allows up to 3 conditions in one output (“Cond 1 AND 2 AND 3”). Link also has a dedicated Launch Control menu; this is the logic behind it.',
  hint:'Two Compares (Speed &lt; 5, TPS &gt; 80) and the Clutch switch all into one AND (it has 3 inputs).',
  inputs:inp('clutch','speed','tps'), output:{label:'Launch Armed', param:'Virtual Aux 1'},
  tests:[{name:'Staged at the line', steps:[step({clutch:true,speed:0,tps:100},true)]},{name:'Rolling', steps:[step({clutch:true,speed:20,tps:100},false)]},{name:'Part throttle', steps:[step({clutch:true,speed:0,tps:40},false)]},{name:'Clutch out', steps:[step({clutch:false,speed:0,tps:100},false)]}]},

 {id:'vtec', world:'Real Systems', title:'VTEC Engagement', par:4, palette:{CMP:3, AND:1},
  story:'On a K-series, the VTEC solenoid switches to the high-lift cam. Engage it only when it helps and the oil is warm.',
  goal:'VTEC ON when <b>RPM &gt; 5200 AND MAP &gt; 70 kPa AND ECT &gt; 60°C</b>.',
  why:'Three Compares into one AND: the exact shape of a Link GP Output with “Cond 1 AND 2 AND 3”.',
  hint:'Three Compares (RPM &gt; 5200, MAP &gt; 70, ECT &gt; 60), all into the AND.',
  inputs:inp('rpm','map','ect'), output:{label:'VTEC Solenoid', param:'Aux 5'},
  tests:[{name:'Pulling hard', steps:[step({rpm:6000,map:150,ect:85},true)]},{name:'Cruise at high RPM', steps:[step({rpm:6000,map:50,ect:85},false)]},{name:'Cold engine', steps:[step({rpm:6000,map:150,ect:40},false)]},{name:'Low RPM', steps:[step({rpm:4000,map:150,ect:85},false)]}]},

 {id:'spray', world:'Real Systems', title:'Intercooler Sprayer', par:4, palette:{CMP:2, AND:1, OR:1},
  story:'Spray water on the intercooler when it\'s heat-soaked at full throttle, or whenever you press the button.',
  goal:'Spray when <b>(IAT &gt; 50°C AND TPS &gt; 90%) OR Spray Button</b>.',
  why:'Mixing AND with OR. PCLink has exactly this: “Cond (1 AND 2) OR 3”.',
  hint:'AND the two Compares together, then OR that with the button.',
  inputs:inp('iat','tps','btn'), output:{label:'IC Sprayer Pump', param:'Aux 7'},
  tests:[{name:'Hot + WOT', steps:[step({iat:60,tps:100,btn:false},true)]},{name:'Hot, cruising', steps:[step({iat:60,tps:30,btn:false},false)]},{name:'Button', steps:[step({iat:25,tps:0,btn:true},true)]},{name:'Cool WOT', steps:[step({iat:30,tps:100,btn:false},false)]}]},

 {id:'boostsafe', world:'Real Systems', title:'Boost Safety Net', par:4, palette:{CMP:3, NOR:1, OR:1, NOT:1},
  story:'Only allow boost control when nothing is wrong. If it\'s too hot or fuel pressure drops, kill boost.',
  goal:'Boost enabled when <b>NOT (ECT &gt; 105 OR IAT &gt; 65 OR Fuel Pressure &lt; 250)</b>.',
  why:'NOR = “none of these”. LinkLite turns it into an AND of flipped conditions for PCLink (De Morgan\'s law).',
  hint:'Three Compares into a NOR. (Or OR + NOT: works, but costs an extra gate.)',
  inputs:inp('ect','iat','fp'), output:{label:'Boost Control Enable', param:'Virtual Aux 2'},
  tests:[{name:'All healthy', steps:[step({ect:90,iat:35,fp:300},true)]},{name:'Overheating', steps:[step({ect:110,iat:35,fp:300},false)]},{name:'Heat soak', steps:[step({ect:90,iat:70,fp:300},false)]},{name:'Fuel pressure drop', steps:[step({ect:90,iat:35,fp:200},false)]}]},

 // ---------- World 3: Timing & Memory ----------
 {id:'fandelay', world:'Timing & Memory', title:'No-Flicker Fan', par:2, palette:{CMP:1, DELAY:1},
  story:'Your fan relay clicks on and off every second around 95°C. Make the temperature hold before switching.',
  goal:'Fan ON only after <b>ECT &gt; 95°C for 3 seconds</b>.',
  why:'A Delay waits before turning on. PCLink: the output\'s “On Delay” setting.',
  hint:'Compare ECT &gt; 95 → Delay (3 s) → Fan.',
  inputs:inp('ect'), output:{label:'Fan Relay', param:'Aux 3'},
  tests:[{name:'Brief spike', steps:[step({ect:97},false,1)]},{name:'Stays hot', steps:[step({ect:97},false,1),step({ect:97},true,2.5)]},{name:'Cools down', steps:[step({ect:97},true,3.5),step({ect:90},false)]}]},

 {id:'hyst', world:'Timing & Memory', title:'Intake Runner Valve', par:1, palette:{HYST:1},
  story:'Variable intake runners (like Toyota TVIS) open at high RPM. They shouldn\'t chatter if RPM hovers around the switch point.',
  goal:'Valve ON above <b>4000 RPM</b> and stays on until RPM <b>falls below 2000</b>.',
  why:'Hysteresis = memory. PCLink does it by having the output check its own status: “Cond (1 AND 2) OR 3”.',
  hint:'Use a Hysteresis block: On above 4000, Off at 2000.',
  inputs:inp('rpm'), output:{label:'Runner Valve', param:'Aux 2'},
  tests:[{name:'Rev up and back down', steps:[step({rpm:3000},false),step({rpm:4200},true),step({rpm:3000},true),step({rpm:2500},true),step({rpm:1800},false),step({rpm:3000},false)]}]},

 {id:'tpsplaus', world:'Timing & Memory', title:'Throttle Sensor Check', par:3, palette:{CMP:2, XOR:1},
  story:'Drive-by-wire throttles have two sensors that should always agree. If one says open and the other says closed, something is broken.',
  goal:'Fault light when <b>(TPS1 &gt; 50%) XOR (TPS2 &gt; 50%)</b>.',
  why:'XOR = “exactly one is on”, i.e. they disagree. PCLink has no XOR, so LinkLite builds it from two Virtual Auxes.',
  hint:'Compare each sensor &gt; 50, then XOR them.',
  inputs:inp('tps','tps2'), output:{label:'Throttle Fault', param:'Aux 6'},
  tests:[{name:'Both closed', steps:[step({tps:5,tps2:5},false)]},{name:'Both open', steps:[step({tps:90,tps2:90},false)]},{name:'Sensor 2 failed', steps:[step({tps:90,tps2:3},true)]},{name:'Sensor 1 failed', steps:[step({tps:2,tps2:80},true)]}]},

 {id:'meth', world:'Timing & Memory', title:'BOSS: Water-Meth Injection', par:5, palette:{CMP:2, AND:1, NOT:1, DELAY:1},
  story:'Meth injection cools the charge so you can run more boost. Spray in real boost, never with an empty tank, and ignore half-second boost spikes.',
  goal:'Pump ON when <b>MAP &gt; 150 AND RPM &gt; 3500 AND tank NOT low</b>, held for <b>0.5 s</b>.',
  why:'Everything together: Compares, NOT, a 3-input AND and an On Delay. Fits in one Link GP Output.',
  hint:'MAP &gt; 150, RPM &gt; 3500 and NOT(Tank Low) into the AND, then a 0.5 s Delay.',
  inputs:inp('map','rpm','tank'), output:{label:'Meth Pump', param:'Aux 8'},
  tests:[{name:'Boost spike', steps:[step({map:160,rpm:4000,tank:false},false,0.2)]},{name:'Full pull', steps:[step({map:180,rpm:5000,tank:false},true,0.7)]},{name:'Tank empty', steps:[step({map:180,rpm:5000,tank:true},false,1)]},{name:'Low RPM', steps:[step({map:180,rpm:3000,tank:false},false,1)]}]},
];

const SANDBOX = {id:'sandbox', world:'Free Build', title:'Sandbox', par:99,
  palette:{CMP:99, AND:99, OR:99, NOT:99, XOR:99, NAND:99, NOR:99, DELAY:99, HYST:99},
  story:'Build anything. Tick “Drive sensors from Live data” to test against the simulator or your car.',
  goal:'Build a circuit, then press <b>📋 PCLink setup</b> to get the exact settings.',
  why:'', hint:'Try a fuel-pump prime, a turbo timer, or a nitrous arming circuit.',
  inputs:inp('rpm','map','ect','iat','tps','lam','speed','running','clutch','btn'),
  output:{label:'My Output', param:'Aux 1'}, tests:[]};

const RANKS = [[0,'Rookie'],[300,'Garage Wrencher'],[800,'Street Tuner'],[1500,'Dyno Regular'],[2500,'Calibration Pro'],[3600,'Link Wizard']];
