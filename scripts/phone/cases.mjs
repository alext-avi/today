// What the regression suite checks. docs/regression.md says how to add a case.
// Steps.swift explains each step. Every case starts from a fresh app and removes what it adds.
const app = "com.alexanderjthomas.today";
const springboard = "com.apple.springboard";
// Until diary-current, the app may show the copy it saved earlier, without the newest meals.
// A first try that failed is repeated after a minute.
const restart = `quit ${app}
open ${app}
patience 80
see diary-current
patience 10`;
const fresh = `${restart}
read calories,goal = * / *
read logged = * logged`;
// {test} is a name that no other run uses, such as "Test 48151". What follows "finally" must
// not expect the totals from before: an interrupted run is cleaned up later, maybe on another day.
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
const removed = `${restart}
${remove("meal-{test}*")}`;
// Up to the question whether to log it. Siri listens for only about five seconds.
const told = `home
siri Log a meal in nackly
see What did you eat*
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
${restart}
see {calories+180} / {goal}
shot diary
scroll meal-{test} soup
${remove("meal-{test}*")}
see {calories} / {goal}
see {logged} logged
gone meal-{test} soup
finally
${removed}`,
  },
  "widget-follows": {
    title: "The Home Screen widget shows a new meal, and its removal",
    suites: ["smoke", "widgets"],
    steps: `${fresh}
home
need nackly x1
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
${removed}`,
  },
  "widgets-together": {
    title: "Two widgets both show a new meal",
    suites: ["widgets"],
    steps: `${fresh}
home
need nackly x2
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
${removed}`,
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
${removed}`,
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
${removed}`,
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
${removed}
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
    title: "A regular with two foods logs each of them",
    suites: ["diary"],
    // Only a chat app can save one. docs/regression.md says how to give the account this one.
    steps: `${fresh}
tap Regulars
need Test regular
under Test regular = Review foods
changes
scroll Log 2 foods
tap Log 2 foods
see {calories+150} / {goal}
see {logged+2} logged
finally
${removed.replaceAll("{test}*", "Test regular *")}`,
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
need nackly x1
patience 90
time widget after a new goal = {calories} / {goal+100}
finally
${restart}
tap Settings
tap Goals
field Calories · kcal = {base}
scroll Save goals
tap Save goals
gone Save goals`,
  },
  "targets-nutrient": {
    title: "Add a nutrient goal that isn't pinned, and remove it",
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
tap Settings
tap Goals
scroll Pin fiber to widget
see Pin fiber to widget = off
finally
${restart}
tap Settings
tap Goals
while Remove fiber
scroll Remove fiber
tap Remove fiber
end
scroll Save goals
tap Save goals
gone Save goals`,
  },
  "health-export": {
    title: "A meal reaches Apple Health and leaves it again",
    suites: ["health"],
    // Health shows only the calories, so they are different each time.
    steps: `${fresh}
tap Settings
tap Activity and Health
scroll Export food diary
need Export food diary = on
tap Close
changes
${add("curry", "{kcal}", 6)}
tap Log meal
see {calories+{kcal}} / {goal}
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
time Health after a new meal = {kcal}, *
open ${app}
${remove("meal-{test}*")}
see {calories} / {goal}
open com.apple.Health
gone {kcal}, *
finally
${removed}`,
  },
  "siri-read": {
    title: "Siri reads the calories that the app shows",
    suites: ["siri"],
    steps: `${fresh}
home
siri Check my calories in nackly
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
see Meal logged.*
open ${app}
see {calories+140} / {goal}
see {logged+1} logged
finally
${removed}`,
  },
  "siri-cancel": {
    title: "A no to Siri logs nothing",
    suites: ["siri"],
    steps: `${fresh}
changes
${told}
siri No
wait 3
${restart}
see {calories} / {goal}
see {logged} logged
finally
${removed}`,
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
${restart}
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
see Connection lost. *
shot offline
${airplane("off")}
wait 10
open ${app}
tap Log meal
see {calories+160} / {goal}
see {logged+1} logged
${restart}
see {calories+160} / {goal}
see {logged+1} logged
finally
${airplane("off")}
wait 5
${removed}`,
  },
  "accessibility-labels": {
    title: "Controls have their names, and Apple's audit finds nothing",
    suites: ["accessibility"],
    // The audit accepts an icon's own name, so it doesn't notice a button that lost its label.
    steps: `${fresh}
see Settings
see Regulars
see Pantry
audit
tap *Quick add
see Close
see Decrease amount
see Increase amount
see Cancel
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
