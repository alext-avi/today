// Widget copy for #94 and #112. Keep it in the extension, including for offline timelines.
let widgetLines = #"""
{
 "pairs": {
  "met": {
   "behind": {
    "long": [
     "{goal} nailed. {goal2}, you’re up.",
     "{goal} in the bag. {goal2} on deck.",
     "{goal} goal met. How about {goal2}?",
     "High five for {goal}! Next up, {goal2}.",
     "{goal} done. Your move, {goal2}.",
     "That’s {goal} sorted. {goal2} next?",
     "{goal} goal hit. Cue {goal2}.",
     "{goal} gets a check. {goal2} gets a nudge.",
     "Nice work on {goal}. A little {goal2}?",
     "{goal} conquered. Over to you, {goal2}.",
     "{goal} goal down. {goal2} still in play.",
     "Crushed {goal}. Any {goal2} in the wings?"
    ]
   },
   "met": {
    "long": [
     "{goal} and {goal2}? Double flex.",
     "{goal} and {goal2}. Both nailed.",
     "Two for two on {goal} and {goal2}!",
     "{goal} met. {goal2} met. Mic drop.",
     "High fives for {goal} and {goal2}!",
     "{goal} and {goal2} goals? Done and done.",
     "{goal} and {goal2}. Take a bow.",
     "You hit {goal} and {goal2}. Hell yes.",
     "{goal} and {goal2} both get a check.",
     "Look who nailed {goal} and {goal2}.",
     "{goal} and {goal2} goals in the bag.",
     "{goal} and {goal2} met. Cue confetti!"
    ]
   }
  },
  "over": {
   "met": {
    "long": [
     "Over on {goal}. Still nailed {goal2}.",
     "{goal} over. {goal2} goal in the bag.",
     "Over on {goal}. Nice work on {goal2}.",
     "{goal} over. {goal2} met. Both count.",
     "Over on {goal}. That {goal2} win stands.",
     "{goal} over. High five for {goal2}.",
     "Over on {goal}. You still hit {goal2}.",
     "{goal} over. {goal2} gets a gold star.",
     "Over on {goal}. Big win on {goal2}.",
     "{goal} over. {goal2} goal? Crushed.",
     "Over on {goal}. Cheers to hitting {goal2}.",
     "{goal} over. Take the win on {goal2}."
    ]
   }
  }
 },
 "goalToReach": {
  "behind": {
   "morning": {
    "long": [
     "{goal} at your own pace today",
     "No rush on {goal} this morning",
     "Still early for {goal} today",
     "{goal} can start whenever",
     "Plenty of day for more {goal}",
     "Lots of time for {goal} ahead",
     "Room for {goal} all day long",
     "Just getting going on {goal}",
     "No need to hurry this morning",
     "Good morning, room for {goal}",
     "Good morning! {goal} can wait"
    ],
    "short": [
     "Morning, no rush",
     "Fresh day ahead",
     "Start when ready",
     "Plenty of day",
     "No hurry at all",
     "Just warming up",
     "Take your time",
     "An unhurried day",
     "A gentle start",
     "Hello, new day",
     "Lots of day left"
    ]
   },
   "afternoon": {
    "long": [
     "Afternoon room for more {goal}",
     "Hours left for {goal} today",
     "No rush on {goal} this afternoon",
     "Still plenty of day for {goal}",
     "More {goal} anytime you want",
     "Time left to top up {goal}",
     "No hurry this afternoon",
     "A little more {goal} could help",
     "Room to add some {goal}",
     "Room today for more {goal}",
     "Still time for {goal} this afternoon"
    ],
    "short": [
     "Day still open",
     "Still lots of day",
     "Still in play",
     "Time still ahead",
     "No pressure here",
     "Every bit counts",
     "More time ahead",
     "Plenty of time",
     "You've got this",
     "Little by little",
     "At your own pace"
    ]
   },
   "evening": {
    "long": [
     "No rush on {goal} tonight",
     "Every bit of {goal} helps",
     "Still room for {goal} tonight",
     "There's room for {goal} tonight",
     "Easy evening, room for {goal}",
     "{goal}, if and when you like",
     "{goal} if you feel like it",
     "{goal} tonight, only if you like",
     "A calm evening needs no hurry",
     "Whatever fits tonight is great",
     "Room for {goal}, no pressure"
    ],
    "short": [
     "Still some time",
     "No rush tonight",
     "No hurry tonight",
     "Evening, friend",
     "Easy evening",
     "You're doing fine",
     "Glad you're here",
     "A gentle evening",
     "Nice and easy",
     "If it suits you",
     "All in good time"
    ]
   }
  },
  "onPace": {
   "morning": {
    "long": [
     "Strong morning start on {goal}",
     "Early momentum on {goal}",
     "{goal} off to a bright start",
     "Nice {goal} progress so far",
     "{goal} right on track today",
     "Solid start on {goal} today",
     "Rolling right along today!",
     "Great morning for {goal}",
     "Hello, early {goal} progress",
     "{goal} already on pace",
     "This morning is going nicely"
    ],
    "short": [
     "Bright start!",
     "Strong start",
     "Great morning",
     "Right on track",
     "Smooth sailing",
     "Nice momentum",
     "Going so well",
     "Lovely start",
     "Look at you go",
     "Off and rolling",
     "What a start"
    ]
   },
   "afternoon": {
    "long": [
     "Steady afternoon for {goal}",
     "{goal} cruising this afternoon",
     "Great headway on {goal} today",
     "Building nicely on {goal}",
     "Fine progress with {goal}",
     "Loving your pace today",
     "Great rhythm this afternoon",
     "{goal} coming along nicely",
     "On a roll with {goal}",
     "Good going on {goal} so far",
     "Afternoon {goal}, right on pace"
    ],
    "short": [
     "Great afternoon",
     "Cruising along!",
     "Steady groove",
     "On a nice roll",
     "Looking bright",
     "Keeping pace",
     "Doing great",
     "Nice rhythm",
     "Smooth progress",
     "Going strong",
     "Love this pace"
    ]
   },
   "evening": {
    "long": [
     "Lovely evening pace on {goal}",
     "Nice progress on {goal} tonight",
     "Right on cue with {goal}",
     "{goal} looking good tonight",
     "Nice steady pace this evening",
     "Good {goal} progress this evening",
     "A strong evening for {goal}",
     "Great day for {goal} so far",
     "{goal} nicely on pace tonight",
     "A smooth evening so far",
     "{goal} going well this evening"
    ],
    "short": [
     "Nice progress",
     "Moving nicely",
     "Lovely evening",
     "Evening groove",
     "Steady climb",
     "Well on pace",
     "Good and steady",
     "On pace tonight",
     "Coming along well",
     "Well on your way",
     "Right on cue"
    ]
   }
  },
  "met": {
   "morning": {
    "long": [
     "Morning win on {goal}",
     "Already hit {goal} today",
     "{goal} goal met this morning!",
     "{goal} checked off your list",
     "Hooray for hitting {goal}",
     "Lovely win on {goal} today",
     "More {goal} welcome anytime",
     "What a way to start the day",
     "All set on {goal} this morning",
     "You reached {goal} this morning",
     "Good morning, {goal} goal reached"
    ],
    "short": [
     "Early win!",
     "Goal met early",
     "Already there!",
     "Morning high five",
     "Nicely done",
     "You did it",
     "Way to go",
     "Lovely milestone",
     "Done by noon!",
     "Gold star morning",
     "Goal met, hooray!"
    ]
   },
   "afternoon": {
    "long": [
     "Afternoon high five for {goal}",
     "Hit the mark on {goal}",
     "Bright afternoon win on {goal}",
     "Box checked on {goal} today",
     "Bonus {goal} always welcome",
     "{goal} goal met this afternoon",
     "A lovely milestone today",
     "That's {goal} taken care of",
     "{goal} goal reached. Nice!",
     "A round of applause for {goal}",
     "{goal} done with style"
    ],
    "short": [
     "Hit the mark",
     "Bravo today",
     "Afternoon win",
     "Checked it off",
     "Happy news",
     "High five",
     "Happy moment",
     "You nailed it",
     "Look at that!",
     "Goal reached",
     "Take a bow"
    ]
   },
   "evening": {
    "long": [
     "Evening cheer for {goal}!",
     "{goal} wrapped up by evening",
     "Cozy win with {goal} tonight",
     "Happy to see your {goal} goal met",
     "Extra {goal} welcome tonight",
     "Lovely way to close the day",
     "A gold star for {goal} tonight",
     "{goal} goal met. Well done",
     "Good evening, {goal} goal met",
     "You got there with {goal}",
     "Take a bow for {goal}"
    ],
    "short": [
     "Evening win!",
     "Job well done",
     "Right on target",
     "Proud moment",
     "Golden evening",
     "Target reached",
     "You got there",
     "Goal met, bravo",
     "Lovely finish",
     "Goal met tonight",
     "Cheers to you"
    ]
   }
  }
 },
 "limit": {
  "within": {
   "morning": {
    "long": [
     "Calm morning for {goal}",
     "Plenty of room for {goal}",
     "Balanced morning with {goal}",
     "Comfortable start on {goal}",
     "Morning feels nice and steady",
     "A relaxed start on {goal}",
     "{goal} all good this morning",
     "Lots of room for {goal} today",
     "{goal} nice and steady so far",
     "Morning, with {goal} on track",
     "A calm start to the day"
    ],
    "short": [
     "Calm morning",
     "Breezy morning",
     "Balanced start",
     "Easy morning",
     "Smooth and easy",
     "Plenty of room",
     "Lots of room",
     "An easy start",
     "Morning, all good",
     "Nice and steady",
     "Good morning"
    ]
   },
   "afternoon": {
    "long": [
     "Calm afternoon for {goal}",
     "Well paced on {goal} today",
     "Room to breathe on {goal}",
     "{goal} comfortably on track",
     "{goal} steady this afternoon",
     "A smooth afternoon so far",
     "Still lots of room for {goal}",
     "So far, so good on {goal}",
     "All good on {goal} today",
     "{goal} on track this afternoon",
     "An easy pace on {goal} today"
    ],
    "short": [
     "Calm afternoon",
     "Nicely paced",
     "Easy afternoon",
     "All calm here",
     "All good here",
     "Calm and smooth",
     "Comfortable pace",
     "Going smoothly",
     "Room to spare",
     "Sailing along",
     "So far, so good"
    ]
   },
   "evening": {
    "long": [
     "Calm evening for {goal}",
     "Balanced evening with {goal}",
     "Nicely on track with {goal}",
     "Plenty of room for {goal} tonight",
     "Nicely balanced on {goal}",
     "A calm hello this evening",
     "{goal} on track this evening",
     "A steady day for {goal}",
     "Room for {goal} this evening",
     "A good, easy pace on {goal}",
     "A nice, even day so far"
    ],
    "short": [
     "Calm evening",
     "Evening balance",
     "All in balance",
     "Nice and calm",
     "Calm and steady",
     "Smooth evening",
     "Evening, all good",
     "Easygoing evening",
     "Peaceful pace",
     "Nice balance",
     "All is well"
    ]
   }
  },
  "near": {
   "morning": {
    "long": [
     "Lively morning for {goal}",
     "A lively morning so far",
     "A friendly hello this morning",
     "{goal} within your limit today",
     "Good morning, room left for {goal}",
     "Still some room for {goal}",
     "There's still room for {goal}",
     "Room left for {goal} this morning",
     "Morning! Room left for {goal}",
     "{goal} moving along this morning",
     "Just a hello about {goal}"
    ],
    "short": [
     "Hi this morning",
     "Hi, good morning",
     "Morning hello",
     "Moving along",
     "Morning, you",
     "Day in motion",
     "A simple hello",
     "Hello there",
     "A lively start",
     "Good to see you",
     "Hello, morning"
    ]
   },
   "afternoon": {
    "long": [
     "Good afternoon, room for {goal}",
     "Afternoon, still room for {goal}",
     "Under your {goal} limit, all calm",
     "A lively afternoon for {goal}",
     "Hello, there's room for {goal}",
     "Afternoon, {goal} within the limit",
     "Some room left for {goal} today",
     "{goal} still within your limit",
     "Afternoon hello about {goal}",
     "Good afternoon, all calm here",
     "An easygoing afternoon hello"
    ],
    "short": [
     "Afternoon, all OK",
     "Calm as can be",
     "Nice to see you",
     "Afternoon hello",
     "Hello, afternoon",
     "Some room left",
     "Day in full swing",
     "Easy and calm",
     "Good afternoon",
     "Hello, all calm",
     "Just a hello"
    ]
   },
   "evening": {
    "long": [
     "{goal} under your limit, all calm",
     "Still room for {goal} this evening",
     "Good evening, room left for {goal}",
     "Some room for {goal} tonight",
     "Evening hello about {goal}",
     "{goal} within your limit tonight",
     "Good evening, {goal} within the limit",
     "Under your {goal} limit tonight",
     "Good evening, all calm here",
     "{goal} still under your limit",
     "Under the {goal} limit this evening"
    ],
    "short": [
     "Cozy evening",
     "Hi, good evening",
     "Pleasant evening",
     "Hi this evening",
     "Hello, evening",
     "Evening hello",
     "Calm and easy",
     "Good evening",
     "Easy check-in",
     "Evening, you",
     "Settling in"
    ]
   }
  },
  "over": {
   "morning": {
    "long": [
     "Over on {goal}, all OK this morning",
     "Over on {goal}, still a fine morning",
     "Over on {goal}, and that's okay",
     "Just one morning of many",
     "One day is a tiny piece",
     "There's more to a day than {goal}",
     "Only {goal}, only one morning",
     "Early {goal}, and life goes on",
     "It's a good day all the same",
     "This morning is about more than {goal}",
     "Good morning, all is well"
    ],
    "short": [
     "A fine morning",
     "Morning, friend",
     "No big deal",
     "Hello, friend",
     "Still a good day",
     "Hey, good morning",
     "All is okay",
     "All fine here",
     "Just a morning",
     "Happy morning",
     "Onward we go"
    ]
   },
   "afternoon": {
    "long": [
     "Over on {goal} today, no fuss",
     "The picture is bigger than {goal}",
     "Just {goal}, just one afternoon",
     "One dot on a much longer line",
     "Some extra {goal}, no worries",
     "{goal} over, and the day goes on",
     "{goal} went over, and that's fine",
     "Just one afternoon of many",
     "Today is about more than {goal}",
     "{goal} over today, all is well",
     "{goal}: just one number of many"
    ],
    "short": [
     "Bigger picture",
     "No worries here",
     "Just a number",
     "A fine afternoon",
     "Part of a week",
     "Hi, all is well",
     "All part of life",
     "You're all good",
     "Just one day",
     "All well today",
     "Afternoon, friend"
    ]
   },
   "evening": {
    "long": [
     "Over on {goal}, a fine day still",
     "A good evening, just as it comes",
     "One evening in a bigger story",
     "{goal} over tonight, and that's OK",
     "One number on one evening",
     "Over on {goal}, still a good evening",
     "One day of {goal}, one of many",
     "Good evening, all is well",
     "{goal} went over, no big deal",
     "There's more to tonight than {goal}",
     "All fine tonight, {goal} included"
    ],
    "short": [
     "Still a fine day",
     "Evening greetings",
     "All good tonight",
     "Part of life",
     "A fine evening",
     "Good evening, you",
     "All okay tonight",
     "One of many days",
     "Evening, all okay",
     "It's all right",
     "A nice evening"
    ]
   }
  }
 },
 "special": {
  "protein": {
   "behind": {
    "long": [
     "More protein whenever it suits you",
     "No need to rush your protein today",
     "A little protein whenever you like",
     "Every bit of protein counts",
     "Lots of room left for protein today",
     "Protein at your own pace is just fine"
    ],
    "short": [
     "Room for protein",
     "Protein, no rush",
     "Protein, your way",
     "More protein fits",
     "Protein, anytime"
    ]
   },
   "onPace": {
    "long": [
     "Protein is cruising along today",
     "Great headway on your protein so far",
     "Protein is moving right along today",
     "On a roll with protein today",
     "Your protein is right on pace",
     "Protein power, nicely paced"
    ],
    "short": [
     "Protein rolling",
     "Great protein!",
     "Protein climbing",
     "Protein on pace",
     "Go, protein, go"
    ]
   },
   "met": {
    "long": [
     "You reached your protein goal today!",
     "All set on protein, more is fine too",
     "Protein box checked with a big smile",
     "Extra protein is welcome anytime today",
     "You did it, protein goal reached",
     "High five for hitting your protein goal"
    ],
    "short": [
     "Protein win!",
     "Protein complete",
     "Protein goal met",
     "Yay for protein",
     "Protein, nailed"
    ]
   }
  },
  "fiber": {
   "behind": {
    "long": [
     "More fiber whenever it suits you",
     "No hurry on fiber, take your time",
     "Every small bit of fiber adds up",
     "Lots of room left for fiber today",
     "Fiber fits in whenever you like",
     "Fiber at your own pace is just fine"
    ],
    "short": [
     "Room for fiber",
     "Fiber, no rush",
     "Fiber, your way",
     "More fiber fits",
     "Fiber, anytime"
    ]
   },
   "onPace": {
    "long": [
     "Fiber is coming along well today",
     "Great headway with your fiber so far",
     "Your fiber is right on pace",
     "Fiber is right on track today",
     "Fiber is looking good today",
     "Good going on fiber today"
    ],
    "short": [
     "Fiber on track",
     "Fiber on pace!",
     "Nice fiber pace",
     "Fiber climbing",
     "Fiber going well"
    ]
   },
   "met": {
    "long": [
     "You hit your fiber goal for today!",
     "Fiber reached, and extra is fine too",
     "Gold star for your fiber today",
     "Fiber box checked with a big smile",
     "More fiber fits nicely if you like",
     "High five for hitting your fiber goal"
    ],
    "short": [
     "Fiber goal met!",
     "Fiber complete",
     "Yay for fiber",
     "Fiber all set",
     "Fiber, nailed"
    ]
   }
  },
  "calories": {
   "within": {
    "long": [
     "Plenty of room left in calories",
     "Calories are nice and steady today",
     "Room to breathe on calories today",
     "Calories are comfortably on track",
     "Calories are nicely paced today",
     "Easy pace on calories so far"
    ],
    "short": [
     "Calories steady",
     "Calories on track",
     "Calories all good",
     "Calories, calm",
     "Calorie room left"
    ]
   },
   "near": {
    "long": [
     "Still under your calorie limit, all calm",
     "Calories are within the limit today",
     "Calories are still within your limit",
     "A lively day for calories",
     "Room left under your calorie limit",
     "Calories are under the limit today"
    ],
    "short": [
     "Under the limit",
     "Within the limit",
     "Calories are okay",
     "Calories, all calm",
     "Some calorie room"
    ]
   },
   "over": {
    "long": [
     "Calories went over, and that's OK",
     "There's more to today than calories",
     "Calories went over today, no big deal",
     "Over on calories, and all is well",
     "Calories are only one number",
     "Calories are one small part of today"
    ],
    "short": [
     "Over, and all OK",
     "Just calories",
     "Only one number",
     "Calories, all okay",
     "Calories, no fuss"
    ]
   }
  }
 },
 "allGoals": {
  "met": {
   "morning": {
    "long": [
     "Every goal met, and it's still morning",
     "All your goals, met before noon",
     "A clean sweep this morning",
     "Good morning, every goal is met",
     "All goals met. What a start",
     "That's every goal met so far",
     "Every goal met, hooray for you",
     "Today's goals are all met",
     "The full set, met this morning",
     "Every goal checked off this morning",
     "You met them all this morning"
    ],
    "short": [
     "All met, wow!",
     "All goals met!",
     "Goals met, yay!",
     "Clean sweep!",
     "Every goal, met",
     "All set already",
     "Each goal met",
     "All met, bravo",
     "A full set!",
     "Every goal is met",
     "Goals all met"
    ]
   },
   "afternoon": {
    "long": [
     "Every goal met this afternoon",
     "A clean sweep this afternoon",
     "All your goals, met. Take a bow",
     "Good afternoon, every goal is met",
     "That's the full set, all met",
     "All goals met. Lovely work",
     "Every goal checked off today",
     "You met every goal today",
     "All of them, met. High five",
     "A full set of goals, nicely done",
     "Every goal met, and nicely done"
    ],
    "short": [
     "All of them, met",
     "All met so far",
     "Lovely, all met",
     "A clean sweep",
     "Full set, bravo",
     "All met, hooray",
     "The whole set!",
     "Woohoo, all met",
     "You met them all",
     "All checked off",
     "Hooray, all met"
    ]
   },
   "evening": {
    "long": [
     "Every goal met. Lovely evening",
     "All your goals, met today",
     "A clean sweep this evening",
     "Good evening, every goal is met",
     "Every one of today's goals, met",
     "All goals met. Take a bow",
     "The full set, met by evening",
     "You met them all today, bravo",
     "All goals met so far today",
     "All met tonight. Well done",
     "Every goal you set, met"
    ],
    "short": [
     "All met tonight",
     "Tonight, all met",
     "Bravo, all met",
     "A full set today",
     "All met, lovely",
     "Goals met, lovely",
     "All of them, yes!",
     "Clean sweep today",
     "Goals met, bravo",
     "Yay, goals met",
     "Goals met tonight"
    ]
   }
  },
  "onTrack": {
   "morning": {
    "long": [
     "Everything on track this morning",
     "All your goals are off to a good start",
     "Good morning, all goals on track",
     "Every goal is in a good place",
     "A good start on every goal",
     "All goals looking good this morning",
     "A smooth morning on every goal",
     "Your goals are on track so far",
     "All of your goals, going well",
     "A steady morning on every goal",
     "Every goal, moving right along"
    ],
    "short": [
     "All on track",
     "All going well",
     "All looking good",
     "Everything's good",
     "Goals on track",
     "All in good order",
     "All going nicely",
     "Good all around",
     "All steady",
     "Good start so far",
     "Goals going great"
    ]
   },
   "afternoon": {
    "long": [
     "Everything on track this afternoon",
     "All your goals are coming along",
     "Good afternoon, goals on track",
     "Every goal is going nicely today",
     "All goals in step this afternoon",
     "All goals going well this afternoon",
     "Your goals are all in good order",
     "Every goal is nicely on track",
     "A good afternoon for every goal",
     "Everything is going well today",
     "All goals steady and on track"
    ],
    "short": [
     "Goals going well",
     "All good today",
     "All moving along",
     "Steady afternoon",
     "All running well",
     "Nice all around",
     "All goals steady",
     "Goals all good",
     "All in step",
     "It's going well",
     "Steady all around"
    ]
   },
   "evening": {
    "long": [
     "Everything on track this evening",
     "Every goal is on track tonight",
     "Good evening, all goals on track",
     "Every goal is looking good tonight",
     "A steady day on every goal",
     "All goals in good order tonight",
     "Goals on track across the board",
     "All of your goals, looking good",
     "Everything is going well tonight",
     "Your goals are all on track today",
     "On track all around this evening"
    ],
    "short": [
     "A steady evening",
     "Still on track",
     "Goals look good",
     "Evening, on track",
     "All well in hand",
     "On track today",
     "Goals are steady",
     "All goals good",
     "All smooth today",
     "Goals doing well",
     "Goals good so far"
    ]
   }
  },
  "toGo": {
   "morning": {
    "long": [
     "A fresh day for every goal",
     "Good morning, take it as it comes",
     "All your goals have time today",
     "Ready when you are this morning",
     "A friendly morning to you",
     "Every goal in its own time",
     "Plenty of day for every goal",
     "One goal at a time is just fine",
     "A new day, at your own pace",
     "Good morning to all your goals",
     "Nothing to rush this morning"
    ],
    "short": [
     "One step at a time",
     "A new day ahead",
     "Day's still young",
     "No rush at all",
     "An easy morning",
     "Start anywhere",
     "Whenever you like",
     "A relaxed start",
     "All yours today",
     "Begin anytime",
     "Open day ahead"
    ]
   },
   "afternoon": {
    "long": [
     "Every goal at its own pace today",
     "There's still some day left",
     "One goal at a time is plenty",
     "Any goal, in any order you like",
     "Good afternoon, no rush on anything",
     "Every goal is still open today",
     "All your goals, at your own pace",
     "A relaxed afternoon is fine too",
     "Good afternoon to all your goals",
     "Still time in the day, no rush",
     "Take the afternoon as it comes"
    ],
    "short": [
     "No rush on goals",
     "When it suits you",
     "One at a time",
     "Take it easy",
     "All still open",
     "Unhurried is fine",
     "Nice and relaxed",
     "An easy afternoon",
     "Here when you are",
     "It's your day",
     "In any order"
    ]
   },
   "evening": {
    "long": [
     "Good evening, no rush on any of it",
     "Any goal, any time this evening",
     "Your goals are here when you are",
     "A gentle evening to you",
     "An unhurried evening to you",
     "No hurry on any goal tonight",
     "A warm hello this evening",
     "A relaxed evening for every goal",
     "The evening is yours",
     "Good to see you this evening",
     "Take tonight at your own pace"
    ],
    "short": [
     "Evening, no rush",
     "Relaxed evening",
     "Hi, easy evening",
     "No rush, no fuss",
     "A quiet hello",
     "In your own time",
     "Glad to see you",
     "Hello, you",
     "Your own pace",
     "A soft evening",
     "An easy night"
    ]
   }
  }
 },
 "nothingLogged": {
  "morning": {
   "long": [
    "Good morning! Your diary is ready",
    "Hello, and welcome to a new day",
    "Your diary is here when you are",
    "Log something whenever it suits you",
    "Morning! Stop by whenever you like",
    "Good morning! What’s cooking?",
    "Give today’s log an opening line?",
    "Hello! Ready to log when you are",
    "Good morning! Log anytime you like",
    "The diary’s awake. You?",
    "Today’s log starts with one bite"
   ],
   "short": [
    "Good morning, you",
    "What’s cooking?",
    "Morning! Hi there",
    "A brand-new day",
    "Hello, day",
    "Log bite one?",
    "Ready anytime",
    "New log today",
    "Here to help",
    "First on deck?",
    "Say hi anytime"
   ]
  },
  "afternoon": {
   "long": [
    "Today’s log is blank. Jump in anywhere.",
    "Nothing logged yet, no rush at all",
    "First log of the day? I’m listening.",
    "Log now, later or whenever suits you",
    "Hello! Your diary is right here",
    "Ready for today’s first log?",
    "Anything to log? Whenever you like",
    "What’s the tastiest thing so far?",
    "Your diary is here all day long",
    "Start with the bite you remember",
    "First log? Start with a favorite."
   ],
   "short": [
    "Here anytime",
    "Hi there, friend",
    "What’d you eat?",
    "Log when you like",
    "Bites so far?",
    "Ready if you are",
    "Hi! No rush",
    "No entries yet",
    "Say hello anytime",
    "All quiet here",
    "Hello to you"
   ]
  },
  "evening": {
   "long": [
    "What was good today? Start there.",
    "Good evening! Log whenever you like",
    "Today’s highlight reel, food edition?",
    "Log something tonight if you like",
    "Your diary is here this evening",
    "Today’s log is blank. No biggie.",
    "First entry in pajamas? Absolutely.",
    "Evening! Add anything you like",
    "Log the meal you’d eat again?",
    "Evening! What was on the menu?",
    "Hello! Here if you want to log"
   ],
   "short": [
    "Good evening! Hi",
    "Here this evening",
    "Your diary's here",
    "Hello from Today",
    "Diary's here",
    "Add notes tonight",
    "A quiet diary",
    "Quick recap?",
    "Best dish?",
    "Evening! Hi there",
    "Log if you like"
   ]
  }
 },
 "slotMissing": {
  "morning": {
   "long": [
    "{slot} roll call! Anything to log?",
    "{slot} check-in. Anything to log?",
    "{slot} in the books? Not yet",
    "Got a minute to log {slot}?",
    "{slot} called. Want to log it?",
    "Morning! Log {slot}?",
    "{slot} hasn’t made the log yet",
    "Morning! Log anything for {slot}?",
    "{slot} didn’t log itself. Rude.",
    "Put {slot} on the record?",
    "Give {slot} a diary debut?"
   ],
   "short": [
    "Meal log, anyone?",
    "Log a bite?",
    "Want to log?",
    "Meal log?",
    "Check the log?",
    "Care to log?",
    "Log a meal now?",
    "Log a meal?",
    "One quick log?",
    "Anything to log?",
    "Meal log time?"
   ]
  },
  "afternoon": {
   "long": [
    "{slot} has entered the chat. Log it?",
    "Got a {slot} update for me?",
    "Put {slot} in the books?",
    "Anything to log under {slot}?",
    "{slot} check! Log anything?",
    "{slot} is off the record. For now.",
    "Any news on the {slot} front?",
    "Log {slot} while it’s fresh?",
    "{slot} is still a mystery to me",
    "Want to log {slot} real quick?",
    "Add {slot} to the log?"
   ],
   "short": [
    "Meal to log now?",
    "Meal log check",
    "Something to log?",
    "Log a quick bite?",
    "Ready to log?",
    "Log anything?",
    "Any bites to log?",
    "Meal to log?",
    "Got bites to log?",
    "Meal log break?",
    "Log break?"
   ]
  },
  "evening": {
   "long": [
    "{slot} recap? I’m all ears.",
    "Log {slot} in your pajamas?",
    "Anything to log for {slot} tonight?",
    "{slot} is still off the books",
    "Time for a quick {slot} recap?",
    "{slot} didn’t make the log. Yet.",
    "Want to pencil in {slot}?",
    "{slot} roll call, night edition",
    "Log {slot} before you call it a day?",
    "Still want to log {slot}?",
    "{slot} plot twist? Fill me in."
   ],
   "short": [
    "Evening log?",
    "A bite to log?",
    "Log tonight?",
    "Meals to log?",
    "Log now or later",
    "Log catch-up?",
    "Log a recap?",
    "Log any bites?",
    "Bite to log?",
    "Quick meal log?",
    "Log in PJs?"
   ]
  }
 }
}
"""#
