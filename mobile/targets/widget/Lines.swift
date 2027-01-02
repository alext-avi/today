// Widget copy for #137. Keep it in the extension, including for offline timelines.
// A line must be true whenever its state is, and must not say what anyone ate.
// "long" has room for a joke, "short" fits most small widgets, and "fallback" is for when neither fits.
let widgetLines = #"""
{
 "goals": {
  "any": {
   "behind": { "short": ["More {goal} to go"] },
   "onPace": { "short": ["{goal} on track"] },
   "met": { "short": ["{goal} goal met"], "fallback": ["{goal} met"] },
   "within": { "short": ["{goal} under limit"] },
   "ahead": { "short": ["{goal} ahead of pace"] },
   "near": { "short": ["{goal} near limit"] },
   "at": { "short": ["{goal} at limit"] },
   "over": { "short": ["{goal} over limit"], "fallback": ["{goal} over"] }
  },
  "protein": {
   "behind": {
    "long": [
     "Somewhere a chicken just got nervous",
     "The yogurt is on standby",
     "Paging the protein department",
     "Your muscles have placed an order",
     "The tofu is ready when you are",
     "The eggs are awaiting instructions"
    ],
    "short": ["Chicken on alert", "Yogurt on standby", "Paging all eggs"]
   },
   "onPace": {
    "long": [
     "The protein logistics are working",
     "The chicken union is taking notes",
     "Protein department: fully staffed",
     "Your muscles got the memo"
    ],
    "short": ["Light weight, baby", "Gains in progress"]
   },
   "met": {
    "long": [
     "Your sleeves never stood a chance",
     "Protein department: closed for business",
     "Protein goal met. Flex responsibly.",
     "Protein goal met. Bring on the jars.",
     "The chickens may relax now"
    ],
    "short": ["Protein: nailed", "Flex responsibly"]
   }
  },
  "fiber": {
   "behind": {
    "long": [
     "The bean committee is standing by",
     "The broccoli would like a word",
     "An oat is waiting for its big break",
     "Release the lentils"
    ],
    "short": ["Calling all oats", "Cue the beans"]
   },
   "onPace": {
    "long": [
     "The lentil lobby is pleased",
     "The bean committee approves",
     "The plumbing is cautiously optimistic",
     "Things are moving along nicely"
    ],
    "short": ["The beans approve", "Moving right along"]
   },
   "met": {
    "long": [
     "Tomorrow morning will be legendary",
     "The bean committee salutes you",
     "Fiber goal met. Clear the calendar.",
     "Reserve the good bathroom"
    ],
    "short": ["Bean business", "Happy plumbing"]
   }
  },
  "calories": {
   "within": {
    "long": [
     "The calorie auditor is napping",
     "Calories are minding their business",
     "Calorie news: there isn’t any",
     "No calorie drama so far"
    ],
    "short": ["No calorie drama", "Calories: no news"]
   },
   "ahead": {
    "long": ["Calories got a head start today", "Calories are running ahead of pace"],
    "short": ["Calories up early"]
   },
   "near": {
    "long": ["Calorie budget: almost spoken for", "Getting close to your calorie limit"],
    "short": ["Near your limit"]
   },
   "at": {
    "long": ["Calories landed right on the limit", "Calories: right on the number"],
    "short": ["Right on the limit"]
   },
   "over": {
    "long": [
     "One day, not a trend",
     "Over on calories. Life continues.",
     "Calories went over. It happens."
    ],
    "short": ["One day of many"]
   }
  },
  "carbohydrate": {
   "behind": { "long": ["The pasta is ready for its close-up"], "short": ["Pasta on hold"] },
   "onPace": { "long": ["The carb train is on time"] },
   "met": { "long": ["Carbs loaded. Marathon optional."], "short": ["Carbs loaded"] }
  },
  "sugar": {
   "within": { "long": ["Sugar is keeping a low profile"] },
   "over": { "long": ["Sugar had its moment today"] }
  },
  "sodium": {
   "within": { "long": ["The salt shaker is behaving"] },
   "over": { "long": ["One salty day, not a trend"] }
  },
  "potassium": {
   "behind": { "long": ["Bananas, this is your moment"], "short": ["Paging all bananas"] },
   "onPace": { "long": ["The bananas have this handled"] },
   "met": { "long": ["The bananas can stand down"] }
  },
  "calcium": {
   "behind": { "long": ["The skeleton has requested calcium"] },
   "onPace": { "long": ["The skeleton crew is on schedule"] },
   "met": { "long": ["Your skeleton sends its regards"], "short": ["Skeleton: pleased"] }
  },
  "iron": {
   "behind": { "long": ["There’s still iron to pump"] },
   "onPace": { "long": ["Pumping iron, right on schedule"], "short": ["Pumping iron"] },
   "met": { "long": ["Iron pumped. No gym required."], "short": ["Iron: pumped"] }
  },
  "vitaminD": {
   "behind": { "long": ["Some sunshine is still on order"] },
   "onPace": { "long": ["Sunny, with steady vitamin D"] },
   "met": { "long": ["Sunshine: accounted for"] }
  }
 },
 "pairs": {
  "met": {
   "behind": {
    "any": {
     "long": [
      "{goal} done. Over to {goal2}.",
      "{goal} clocked out. {goal2}, you’re up.",
      "{goal} in the bag. {goal2} on deck.",
      "{goal} met. {goal2} to go."
     ]
    },
    "fiber/protein": { "long": ["Fiber met. Paging the protein department"] },
    "protein/fiber": { "long": ["Protein met. Fiber: release the lentils"] }
   },
   "met": {
    "any": {
     "long": [
      "{goal} and {goal2}? Double flex.",
      "{goal} and {goal2}: two for two",
      "{goal} and {goal2} both met"
     ]
    },
    "fiber/protein": { "long": ["Protein and fiber met. Flex, then flush."] }
   }
  },
  "over": {
   "met": {
    "any": {
     "long": [
      "Over on {goal}. That {goal2} win stands.",
      "Over on {goal}. {goal2} still nailed.",
      "{goal} over. {goal2} met."
     ]
    }
   }
  }
 },
 "all": {
  "met": {
   "long": [
    "All goals met. Roll credits",
    "Every goal met. Act casual.",
    "All goals met. Print the certificate.",
    "All goals met. Alert the press."
   ],
   "short": ["Clean sweep!"],
   "fallback": ["All goals met"]
  },
  "onTrack": {
   "long": ["All goals on track. No notes.", "All goals on track. Suspicious."],
   "short": ["All goals on track"],
   "fallback": ["All on track"]
  },
  "toGo": {
   "long": ["The to-eat list is wide open"],
   "short": ["Goals still open"]
  }
 },
 "empty": {
  "any": { "short": ["What’s cooking?", "What’d you eat?", "Nothing logged yet"] },
  "morning": {
   "long": [
    "First entry in pajamas? Absolutely.",
    "Cold pizza for breakfast? Log it.",
    "Today’s log starts with one bite"
   ]
  },
  "afternoon": {
   "long": [
    "Today’s log is blank. Jump in anywhere.",
    "What’s the tastiest thing so far?",
    "Start with the bite you remember"
   ]
  },
  "evening": {
   "long": [
    "What was good today? Start there.",
    "What was on the menu today?",
    "Log the meal you’d eat again?"
   ],
   "short": ["Best bite today?"]
  }
 },
 "slot": {
  "any": {
   "long": [
    "Log {slot} while it’s fresh?",
    "{slot} didn’t log itself. Rude.",
    "{slot} is a mystery. Log it?",
    "{slot} roll call! Log it?",
    "{slot} hasn’t made the log yet"
   ],
   "short": ["Log {slot}?"],
   "fallback": ["Meal to log?"]
  },
  "morning": { "long": ["Log {slot} over coffee?"] },
  "evening": { "long": ["Log {slot} before bed?"] }
 }
}
"""#
