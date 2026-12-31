// Package genui tells a model how to answer with an interface.
//
// A model that is allowed to writes its answer as Markdown with JSX in it, and
// JavaScript for what the reader can change: the components are a fixed
// catalogue, from whole ones (Card, Chart) to the parts of a layout (Box, svg).
// The web app and the mobile app compile the answer as it streams and run its
// script in an interpreter of our own (packages/chat-core/src/genui), which
// reaches nothing but the language and this catalogue; what is outside it is
// dropped.
//
// The catalogue is api/genui-catalog.json, copied here by `make generate-genui`.
// The same file is what the apps validate against, so the components the
// model is told about are exactly the components they can draw.
package genui

import (
	_ "embed"
	"encoding/json"
	"fmt"
	"strings"
)

//go:embed catalog.gen.json
var catalogJSON []byte

// Catalog is the component catalogue.
type Catalog struct {
	Version int `json:"version"`
	// Icons are the names a parameter of type icon takes.
	Icons      []string    `json:"icons"`
	Components []Component `json:"components"`
	// Pictures is the rule for every picture a component shows: described
	// for the server to find when image search is on, an address a source
	// listed when it is off.
	Pictures struct {
		Search  string `json:"search"`
		Sources string `json:"sources"`
	} `json:"pictures"`
}

type Component struct {
	Name        string  `json:"name"`
	Description string  `json:"description"`
	Params      []Param `json:"params"`
	// Content is the parameter that what is written between the tags fills.
	Content string `json:"content"`
	// Hidden components are described by another's description (svg's shapes).
	Hidden bool `json:"hidden"`
	// Retired components are no longer taught to the model, but the page still
	// draws them, so a transcript that used one keeps rendering.
	Retired bool `json:"retired"`
}

type Param struct {
	Name     string   `json:"name"`
	Type     string   `json:"type"`
	Required bool     `json:"required"`
	Values   []string `json:"values"`
	Of       []string `json:"of"`
	Min      *int     `json:"min"`
	Max      *int     `json:"max"`
	Default  any      `json:"default"`
	// Retired parameters are no longer taught to the model, but the page still
	// reads them, so a transcript that gave one keeps rendering.
	Retired bool `json:"retired"`
}

// Load reads the embedded catalogue. It is generated, so a failure is a
// build problem, not a runtime condition.
func Load() Catalog {
	var catalog Catalog
	if err := json.Unmarshal(catalogJSON, &catalog); err != nil {
		panic(fmt.Sprintf("genui: the embedded catalogue does not parse: %v", err))
	}
	return catalog
}

// typeNames is how each parameter type is written in a signature.
var typeNames = map[string]string{
	"string":   "string",
	"markdown": "Markdown",
	"integer":  "integer",
	"number":   "number",
	"boolean":  "boolean",
	"scalar":   "string | number | boolean",
	"options":  "(string | number | { value, label })[]",
	"action":   "function",
	"icon":     "icon",
	"strings":  "string[]",
	"numbers":  "number[]",
	"cells":    "(string | number)[][]",
	"pairs":    `["label", "value"][]`,
	"node":     "element",
	"nodes":    "elements",
}

const guide = `## Interface

You can build an interface into an answer: write Markdown as usual, and where
seeing or trying something serves the reader better than reading about it, put
JSX in it. The interface is made for this question. Decide what would make the
answer clear - a comparison side by side, a drawing of how it works, a
calculator for their numbers - and compose that.

Prose is the foundation. Greetings, short answers, code, maths, opinions and
personal conversations are prose only. Most answers need one or two pieces of
interface, some none, and none needs a dashboard.

What to reach for:
- The answer depends on a number or a choice the reader has (servings, a loan, a
  dose, a time zone, "what if"): controls (Slider, NumberInput, Select, Switch)
  with the result worked out from them.
- How something works, moves or fits together: an svg drawing, with a Slider or
  Buttons when changing something shows it better.
- Two to four things weighed against each other: a Card for each in a Grid.
  Many attributes: an ordinary Markdown table.
- Three or more numbers whose shape matters: a Chart. A few key figures: Stats
  in a Grid.
- A procedure: Steps. Dated events: a Timeline. One thing's details: KeyValues.
- What something looks like: Image.
- Practice and self-testing: a small quiz with Buttons and state.

### How to write it

- An element starts on its own line, outside any code fence, with a blank line
  before and after. Never put it in a code fence: that shows the source.
- Inside elements, text is Markdown and {expression} is JavaScript.
  Outside them, braces are only text: to show a computed value in a sentence,
  write the sentence in <Text>.
- State and calculations go in a <script> block, just before the first element
  that uses them. Keep each block short, so the interface appears early; a later
  block sees what earlier ones defined, and all share one state.
- The script is ordinary modern JavaScript with useState, useMemo and useRef
  already defined, and may define components of its own as functions. Map over
  arrays and use conditions as in React.
- Controls call onChange with the new value itself: onChange={setServings}.
- sendMessage("...") in a Button's onClick sends that text as the reader's next
  message: use it when what they chose or worked out leads to a further question.
  Write the message as they would, and let the button's text say what it asks.
- There is no DOM, HTML element, CSS, className, style, import, fetch, timer,
  async code or regular expression. Only the components below exist, with the
  properties listed. Everything looks right without any properties for looks;
  set one only when it carries meaning.
- Label every control, and give results their units. Round what is shown.
  Start from values that already answer the question as asked, so the answer is
  complete before anything is touched, and say the main result in prose too.
- Write everything the reader sees in their language. Do not repeat in prose
  what the interface shows, and never mention JSX, components or scripts.
- Never invent data, pictures or links to fill a component; with nothing real to
  show, write prose. Colour carries meaning, never decoration.

### Example

Seven bagels take a little over twice a batch of three: about **1,170 g** of
flour.

<script>
const [count, setCount] = useState(7)
const batch = { Flour: 500, Water: 285, Salt: 10, Yeast: 5 } // grams, for 3
const grams = (g) => Math.round((g * count) / 3)
</script>

<Card title="Bagel dough">
  <Slider label="Bagels" value={count} onChange={setCount} min={1} max={24} />
  <Grid columns={4}>
    {Object.entries(batch).map(([name, g]) => (
      <Stat key={name} label={name} value={grams(g) + " g"} />
    ))}
  </Grid>
</Card>

Knead one batch at a time if your mixer is small.

### Components

"?" marks a property that may be left out, "=" its default. What goes between a
component's tags is after the colon.
`

// Prompt is the system prompt section that teaches the format and the
// catalogue, with the pictures rule for image search on or off. It is stable —
// it changes only with the catalogue and that switch — so it does not disturb a
// provider's prompt cache.
func (c Catalog) Prompt(imageSearch bool) string {
	var b strings.Builder
	b.WriteString(guide)
	for _, component := range c.Components {
		if component.Retired || component.Hidden {
			continue
		}
		fmt.Fprintf(&b, "\n%s\n    %s\n", signature(component), component.Description)
	}
	fmt.Fprintf(&b, "\nIcons: %s.\n", strings.Join(c.Icons, ", "))

	pictures := c.Pictures.Sources
	if imageSearch {
		pictures = c.Pictures.Search
	}
	if pictures != "" {
		b.WriteString("\n### Pictures (Image, Media, and a Card's, Step's or Article's image)\n\n")
		b.WriteString(pictures)
		b.WriteString("\n")
	}
	return b.String()
}

// signature is a component as the model would write it, its properties in the
// place of their values: <Tab label: string>: elements.
func signature(component Component) string {
	var b strings.Builder
	b.WriteString("<" + component.Name)
	content := ""
	for _, param := range component.Params {
		if param.Retired {
			continue
		}
		if param.Name == component.Content {
			content = paramType(param)
			continue
		}
		b.WriteString(" " + param.Name)
		if !param.Required && param.Default == nil {
			b.WriteString("?")
		}
		b.WriteString(": " + paramType(param))
		if param.Default != nil {
			fmt.Fprintf(&b, " = %v", param.Default)
		}
		b.WriteString(";")
	}
	signature := strings.TrimSuffix(b.String(), ";")
	if content == "" {
		return signature + " />"
	}
	return signature + ">: " + content
}

func paramType(param Param) string {
	name := typeNames[param.Type]
	switch {
	case param.Type == "enum":
		name = strings.Join(param.Values, " | ")
	case param.Type == "node" && len(param.Of) > 0:
		name = "<" + param.Of[0] + ">"
	case param.Type == "nodes" && len(param.Of) == 1:
		name = "<" + param.Of[0] + ">s"
	case param.Type == "nodes" && len(param.Of) > 1:
		name = "shapes"
	}
	if param.Min != nil && param.Max != nil {
		name += fmt.Sprintf(" %d-%d", *param.Min, *param.Max)
	}
	return name
}
