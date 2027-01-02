// Widget copy for #137. Keep it in the extension, including for offline timelines.
// A line must be true whenever its state is, and must not say what anyone ate.
// The joke is on the nutrient or the app, never on the person, their body or a missed goal.
// "standout" is at least half a minimum, far ahead of pace. "behind" is a real gap after noon.
// "long" has room for a joke, and "morning" is one that is only true before noon. "short" fits
// most small widgets, and "fallback" is for when neither fits.
let widgetLines = #"""
{
 "goals": {
  "any": {
   "behind": { "short": ["More {goal} to go"] },
   "standout": {
    "morning": ["Half your {goal} before damn noon"],
    "short": ["{goal}: way ahead"]
   },
   "met": { "long": ["{goal} met. Hell yes."], "short": ["{goal} goal met"], "fallback": ["{goal} met"] },
   "near": { "short": ["{goal} near limit"] },
   "at": { "short": ["{goal} at limit"] },
   "over": { "short": ["{goal} over limit"], "fallback": ["{goal} over"] }
  },
  "protein": {
   "behind": {
    "long": [
     "Protein still has work to do",
     "Somewhere a chicken just got nervous",
     "Paging the protein department",
     "The eggs are awaiting instructions",
     "Protein’s late. Classic damn protein."
    ],
    "short": ["Chicken on alert", "Paging all eggs"]
   },
   "standout": {
    "morning": ["Half your protein. Before damn lunch."],
    "long": [
     "Protein’s having a hell of a day.",
     "Somewhere, a chicken is impressed.",
     "Protein showed up with a forklift.",
     "The protein department is showing off."
    ],
    "short": ["Protein: hell yes", "Protein’s flexing"]
   },
   "met": {
    "long": [
     "Your sleeves never stood a chance",
     "Protein department: closed for business",
     "Protein met. Big cluck energy.",
     "Protein met. Damn right.",
     "Protein goal met. Flex responsibly.",
     "Protein goal met. Bring on the jars.",
     "The chickens may relax now"
    ],
    "short": ["Protein: nailed", "Big cluck energy"]
   }
  },
  "fiber": {
   "behind": {
    "long": [
     "Release the lentils",
     "The bean committee is standing by",
     "The broccoli would like a word",
     "Fiber’s late. Summon the damn beans."
    ],
    "short": ["Calling all oats", "Cue the beans"]
   },
   "standout": {
    "morning": ["Half your fiber. Before damn lunch.", "Half your fiber by noon? Cocky."],
    "long": [
     "Fiber’s on a power trip.",
     "The fiber lobby is getting cocky.",
     "Fiber’s way ahead. Clear the runway."
    ],
    "short": ["Fiber: hell yes", "Fiber’s on a roll"]
   },
   "met": {
    "long": [
     "Fiber met. Godspeed, plumbing.",
     "Fiber met. The throne awaits.",
     "Fiber met. May the flush be with you.",
     "Tomorrow morning will be legendary",
     "Fiber goal met. Clear the calendar.",
     "Reserve the good bathroom"
    ],
    "short": ["Fiber: nailed it", "Bean business", "The throne awaits"]
   }
  },
  "calories": {
   "near": { "long": ["Calorie budget nearly spoken for"], "short": ["Near calorie limit"] },
   "at": { "long": ["Calories landed right on the limit"] },
   "met": { "long": ["Calorie goal met. Ring the damn bell."], "short": ["Calorie goal met"] },
   "over": {
    "long": ["One day, not a trend", "Over on calories. Life goes on."],
    "short": ["One day of many"]
   }
  },
  "carbohydrate": {
   "behind": { "long": ["The pasta is ready for its close-up"], "short": ["Cue the damn pasta"] },
   "standout": { "long": ["The carb train is early. For once."], "short": ["Carbs: hell yes"] },
   "met": { "long": ["Carbs loaded. Marathon optional."], "short": ["Carbs loaded"] }
  },
  "potassium": {
   "behind": { "long": ["Bananas, this is your moment"], "short": ["Paging all bananas"] },
   "standout": { "long": ["The bananas have lost their minds"], "short": ["Bananas: feral"] },
   "met": { "long": ["Potassium met. The bananas can rest."], "short": ["Bananas: thrilled"] }
  },
  "calcium": {
   "behind": { "long": ["The skeleton has requested calcium"] },
   "standout": { "long": ["Your skeleton is showing off"], "short": ["Skeleton: smug"] },
   "met": { "long": ["Your skeleton sends its regards"], "short": ["Skeleton: pleased"] }
  },
  "iron": {
   "behind": { "long": ["There’s still iron to pump"] },
   "standout": { "long": ["Pumping iron like a damn blacksmith"] },
   "met": { "long": ["Iron pumped. No gym required."], "short": ["Iron: pumped"] }
  },
  "vitaminD": {
   "behind": { "long": ["Some sunshine is still on order"] },
   "standout": { "long": ["Vitamin D is blindingly ahead"] },
   "met": { "long": ["Vitamin D met. Shades optional."] }
  }
 },
 "pairs": {
  "met": {
   "behind": {
    "any": {
     "long": [
      "{goal} done. Over to {goal2}.",
      "{goal} clocked out. {goal2}, you’re up.",
      "{goal} met. {goal2} to go."
     ]
    },
    "fiber/protein": { "long": ["Fiber met. Paging the protein department"] },
    "protein/fiber": { "long": ["Protein met. Fiber: release the lentils"] }
   },
   "met": {
    "any": {
     "long": [
      "{goal} and {goal2}? Damn right.",
      "{goal} and {goal2}: two for two",
      "{goal} and {goal2} both met"
     ]
    },
    "fiber/protein": {
     "long": [
      "Protein & fiber: flex and flush.",
      "Protein & fiber: a hell of a duo.",
      "Protein & fiber met. Lift with care."
     ]
    }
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
    "All goals met. Be smug about it.",
    "All goals met. Hell of a day.",
    "All goals met. Roll credits",
    "Every goal met. Act casual."
   ],
   "short": ["Clean sweep!", "Smug mode: earned", "All goals met"]
  }
 },
 "empty": {
  "any": { "short": ["What’s cooking?", "What’d you eat?", "Feed the damn log"], "fallback": ["Log a bite?"] },
  "morning": {
   "long": ["First entry in pajamas? Absolutely.", "Cold pizza for breakfast? Log it."]
  },
  "afternoon": {
   "long": ["Today’s log is blank. Jump in anywhere.", "What’s the tastiest thing so far?"]
  },
  "evening": {
   "long": ["What was good today? Start there.", "Log the meal you’d eat again?"],
   "short": ["Best bite today?"]
  }
 },
 "slot": {
  "any": {
   "long": [
    "Log {slot} while it’s fresh?",
    "{slot} didn’t log itself. Rude.",
    "{slot}: a mystery. Log it?",
    "{slot} roll call! Log it?"
   ],
   "short": ["Log {slot}?"],
   "fallback": ["Meal to log?"]
  }
 }
}
"""#
