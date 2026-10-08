/* ===== CONFIG: SAFETY THRESHOLDS (edit here). DEMO VALUES - must be validated by IMD / district health officials. =====
   levels: index 1=moderate 2=high 3=very_high 4=extreme. A hazard is active only when its value reaches the first number. */
const SAFETY_CONFIG={
 heat:{tempC:[37,40,43,45],useFeelsLike:true,humidityBumpPct:60,middayHours:[11,16]}, // temp (or feels-like) in C
 rain:{mmPerDay:[35,64.5,115.6,204.5]},      // IMD: heavy>=64.5, very heavy>=115.6, extremely heavy>=204.5
 wind:{gustKmh:[40,50,62,89]},
 lightning:{weatherCodes:{95:3,96:4,99:4}},  // WMO thunderstorm codes -> level
 priority:['lightning','heat','rain','wind'], // tie-break
 health:{mosquitoRainMm:15.6,waterborneRainMm:64.5,snakeMonths:[6,7,8,9],snakeRainMm:15.6}
};
