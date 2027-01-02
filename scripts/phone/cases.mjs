// What the regression suite checks. docs/regression.md says how to add a case.
// Steps.swift explains each step. Every case starts from a fresh app and removes what it adds.
const app = "com.alexanderjthomas.today";
const springboard = "com.apple.springboard";
const fresh = `quit ${app}
open ${app}
see Food diary
read calories,goal = * / *
read logged = * logged`;
// {test} is a name that no other run uses, such as "Test 48151".
const add = (food, calories, protein) => `tap *Quick add
field Food = {test} ${food}
field Calories · kcal = ${calories}
field Protein · g = ${protein}`;
const remove = (name) => `while ${name}
scroll ${name}
tap ${name}
scroll Delete item
tap Delete item
tap Delete
gone Edit food
end
scroll Settings`;
const removed = `quit ${app}
open ${app}
see Food diary
${remove("meal-{test}*")}`;
const restored = `${removed}
see {calories} / {goal}
see {logged} logged`;
// Up to the question whether to log it. Siri listens for only about five seconds.
const told = `home
siri Log a meal in nackly
need What did you eat*
siri {test} broth
see How many calories*
siri 140 calories
see *broth*140*`;
const airplane = (state) => `quit com.apple.Preferences
open com.apple.Preferences
turn Airplane Mode = ${state}`;

export const cases = {
  "diary-meal": {
    title: "Log, change and delete a meal, and see the totals follow",
    suites: ["smoke", "diary"],
    // The flow in mobile/.maestro/android-preview.yaml covers the same.
    android: true,
    steps: `${fresh}
changes
${add("soup", 120, 10)}
tap Log meal
see {calories+120} / {goal}
see {logged+1} logged
scroll meal-{test} soup
tap meal-{test} soup
tap Increase amount
see ≈ 180 kcal
tap Save changes
scroll Settings
see {calories+180} / {goal}
quit ${app}
open ${app}
see {calories+180} / {goal}
shot diary
scroll meal-{test} soup
${remove("meal-{test}*")}
see {calories} / {goal}
see {logged} logged
gone meal-{test} soup
finally
${restored}`,
  },
  "widget-follows": {
    title: "The Home Screen widget shows a new meal, and its removal",
    suites: ["smoke", "widgets"],
    steps: `${fresh}
home
need Calories
patience 90
see {calories} / {goal}
open ${app}
changes
${add("toast", 130, 5)}
tap Log meal
see {calories+130} / {goal}
home
time widget after a new meal = {calories+130} / {goal}
shot widget
open ${app}
${remove("meal-{test}*")}
see {calories} / {goal}
home
time widget after a removal = {calories} / {goal}
finally
${restored}`,
  },
  "widgets-together": {
    title: "Two widgets both show a new meal",
    suites: ["widgets"],
    steps: `${fresh}
home
need Calories x2
patience 90
time both widgets before = {calories} / {goal} x2
open ${app}
changes
${add("salad", 170, 8)}
tap Log meal
see {calories+170} / {goal}
home
time both widgets after a new meal = {calories+170} / {goal} x2
finally
${restored}`,
  },
  "diary-two-foods": {
    title: "Two foods add up, and deleting one keeps the other",
    suites: ["diary"],
    steps: `${fresh}
read protein = * / * g
changes
${add("rice", 200, 4)}
tap Log meal
see {logged+1} logged
${add("beans", 150, 9)}
tap Log meal
see {calories+350} / {goal}
see {protein+13} / * g
see {logged+2} logged
${remove("meal-{test} rice")}
see {calories+150} / {goal}
see {protein+9} / * g
scroll meal-{test} beans
finally
${restored}`,
  },
  "diary-slot": {
    title: "Move a meal to a slot",
    suites: ["diary"],
    steps: `${fresh}
changes
${add("bread", 90, 3)}
tap Log meal
scroll meal-{test} bread
tap meal-{test} bread
tap Meal
need Lunch
tap Lunch
tap Save changes
scroll {test} bread, Lunch · *
scroll Settings
see {calories+90} / {goal}
finally
${restored}`,
  },
  "diary-favorite": {
    title: "Save a favorite, log it again and remove it from the list",
    suites: ["diary"],
    steps: `${fresh}
changes
${add("stew", 210, 12)}
field Save as a favorite · optional = {test} favorite
tap Log meal
see {calories+210} / {goal}
tap Regulars
scroll {test} favorite
tap Close
tap *Quick add
tap {test} favorite
see ≈ 210 kcal
tap Log meal
see {calories+420} / {goal}
see {logged+2} logged
finally
${restored}
tap Regulars
while {test} favorite
scroll {test} favorite
under {test} favorite = Edit
see {test} favorite
scroll Remove from list
tap Remove from list
tap Remove
gone Edit regular meal
end`,
  },
  "diary-regular-foods": {
    title: "A regular with several foods logs each of them",
    suites: ["diary"],
    // Only a chat app can save one, so the test account needs it beforehand.
    steps: `${fresh}
tap Regulars
need Review foods`,
  },
  "targets-calories": {
    title: "Change the calorie goal, and the app and widget agree",
    suites: ["targets"],
    steps: `${fresh}
tap Settings
tap Goals
read base = Calories · kcal
changes
field Calories · kcal = {base+100}
scroll Save goals
tap Save goals
see {calories} / {goal+100}
home
need Calories
patience 90
time widget after a new goal = {calories} / {goal+100}
finally
open ${app}
quit ${app}
open ${app}
tap Settings
tap Goals
field Calories · kcal = {base}
scroll Save goals
tap Save goals
see {calories} / {goal}`,
  },
  "targets-nutrient": {
    title: "Add a nutrient goal, unpin it and remove it",
    suites: ["targets"],
    steps: `${fresh}
tap Settings
tap Goals
scroll Add nutrient
tap Add nutrient
need Fiber
changes
tap Fiber
field Fiber · g = 25
scroll Pin fiber to widget
turn Pin fiber to widget = off
scroll Save goals
tap Save goals
see Fiber
see * / 25 g
shot fiber
finally
quit ${app}
open ${app}
tap Settings
tap Goals
while Remove fiber
scroll Remove fiber
tap Remove fiber
end
scroll Save goals
tap Save goals
see Protein
gone Fiber`,
  },
  "health-export": {
    title: "A meal reaches Apple Health and leaves it again",
    suites: ["health"],
    steps: `${fresh}
tap Settings
tap Activity and Health
scroll Export food diary
need Export food diary = on
tap Close
changes
${add("curry", 137, 6)}
tap Log meal
see {calories+137} / {goal}
quit com.apple.Health
open com.apple.Health
tap UIA.Health.Browse.BrowseTab
scroll Nutrition, Forward
tap Nutrition, Forward
scroll Dietary Energy*
tap Dietary Energy*
scroll Show All Data
tap Show All Data
patience 60
time Health after a new meal = 137, *
open ${app}
${remove("meal-{test}*")}
see {calories} / {goal}
open com.apple.Health
gone 137, *
finally
${restored}`,
  },
  "siri-read": {
    title: "Siri reads the calories that the app shows",
    suites: ["siri"],
    steps: `${fresh}
home
siri Check my calories in nackly
need Calories. *
see Calories. {calories} kcal logged. *
shot siri`,
  },
  "siri-log": {
    title: "A meal told to Siri is logged once, after a yes",
    suites: ["siri"],
    steps: `${fresh}
changes
${told}
siri Yes
patience 20
see Meal logged.
open ${app}
see {calories+140} / {goal}
see {logged+1} logged
finally
${restored}`,
  },
  "siri-cancel": {
    title: "A no to Siri logs nothing",
    suites: ["siri"],
    steps: `${fresh}
changes
${told}
siri No
wait 3
quit ${app}
open ${app}
see {calories} / {goal}
see {logged} logged
finally
${restored}`,
  },
  "lifecycle-background": {
    title: "The diary is the same after the background and a cold start",
    suites: ["lifecycle"],
    steps: `${fresh}
tap *Quick add
field Food = {test} draft
home
wait 3
open ${app}
holds Food = {test} draft
tap Close
see {calories} / {goal}
quit ${app}
open ${app}
see {calories} / {goal}
see {logged} logged`,
  },
  "lifecycle-offline": {
    title: "A meal that fails offline is saved once when the phone is online",
    suites: ["lifecycle"],
    // Without one, Airplane Mode also cuts off the Mac, and only a person can undo that.
    cable: true,
    steps: `${fresh}
changes
${airplane("on")}
open ${app}
see {calories} / {goal}
${add("noodles", 160, 7)}
tap Log meal
patience 30
see Log meal
shot offline
tap Log meal
see Log meal
${airplane("off")}
wait 10
open ${app}
tap Log meal
see {calories+160} / {goal}
see {logged+1} logged
quit ${app}
open ${app}
see {calories+160} / {goal}
see {logged+1} logged
finally
${airplane("off")}
wait 5
${restored}`,
  },
  "accessibility-labels": {
    title: "Every control has a name and is large enough to touch",
    suites: ["accessibility"],
    steps: `${fresh}
audit
tap *Quick add
see Log meal
audit`,
  },
  "accessibility-large-text": {
    title: "The main controls work with large text",
    suites: ["accessibility"],
    steps: `launch ${app} = AccessibilityL
see nackly
shot large-text
scroll Food diary
tap *Quick add
scroll Calories · kcal
see Log meal
shot large-form
tap Cancel
scroll Settings
tap Settings
see Goals
quit ${app}`,
  },
  "accessibility-light": {
    title: "The diary can be used in light and in dark",
    suites: ["accessibility"],
    steps: `${fresh}
changes
appearance light
see {calories} / {goal}
shot light
appearance dark
see {calories} / {goal}
shot dark
finally
look ${springboard}
appearance {appearance}`,
  },
};
