package genui

import (
	"strings"
	"testing"
)

func TestCatalogueLoadsAndIsWellFormed(t *testing.T) {
	catalog := Load()
	if len(catalog.Components) == 0 {
		t.Fatal("empty catalogue")
	}
	names := map[string]bool{}
	for _, c := range catalog.Components {
		if names[c.Name] {
			t.Errorf("%s is declared twice", c.Name)
		}
		names[c.Name] = true
	}
	for _, c := range catalog.Components {
		optional, content := false, false
		for _, p := range c.Params {
			if _, known := typeNames[p.Type]; !known && p.Type != "enum" {
				t.Errorf("%s.%s has unknown type %q", c.Name, p.Name, p.Type)
			}
			if p.Type == "enum" && len(p.Values) == 0 {
				t.Errorf("%s.%s is an enum with no values", c.Name, p.Name)
			}
			for _, of := range p.Of {
				if !names[of] {
					t.Errorf("%s.%s accepts unknown component %q", c.Name, p.Name, of)
				}
			}
			// The older blocks gave arguments by position, so a required
			// parameter after an optional one could never be given.
			if !p.Required {
				optional = true
			} else if optional {
				t.Errorf("%s.%s is required but follows an optional parameter", c.Name, p.Name)
			}
			if p.Name == c.Content {
				content = true
			}
		}
		if c.Content != "" && !content {
			t.Errorf("%s's content is %q, which it has no parameter for", c.Name, c.Content)
		}
	}
	if len(catalog.Icons) == 0 {
		t.Error("no icons")
	}
}

func TestPromptListsEveryComponent(t *testing.T) {
	catalog := Load()
	prompt := catalog.Prompt(false)
	for _, c := range catalog.Components {
		if c.Retired || c.Hidden {
			continue
		}
		if !strings.Contains(prompt, "\n"+signature(c)+"\n") {
			t.Errorf("prompt does not list %s", signature(c))
		}
	}
	if strings.Contains(prompt, "openchat-ui") {
		t.Error("the prompt still teaches the older blocks")
	}
	if strings.Contains(prompt, "\n<circle") {
		t.Error("svg's shapes are listed one by one")
	}
}

// How a signature reads, as the guide's "Components" says it does.
func TestSignature(t *testing.T) {
	want := map[string]string{
		"Tab":    "<Tab label: string>: elements",
		"Steps":  "<Steps>: <Step>s",
		"Grid":   "<Grid columns: integer 1-4 = 2>: elements",
		"Switch": "<Switch checked: boolean; onChange: function; label: string />",
		"Badge":  "<Badge tone: neutral | info | success | warning | danger = neutral>: string",
	}
	for _, c := range Load().Components {
		if w, ok := want[c.Name]; ok && signature(c) != w {
			t.Errorf("signature(%s) = %q, want %q", c.Name, signature(c), w)
		}
	}
}

func TestRetiredComponentsAreNotTaught(t *testing.T) {
	prompt := Load().Prompt(false)
	if strings.Contains(prompt, "\n<Table") {
		t.Error("the retired Table component is still in the model's instructions")
	}
	if !strings.Contains(prompt, "Markdown table") {
		t.Error("the instructions no longer say tables are Markdown")
	}
}

// Pictures are described for the server to find with image search on, and
// are addresses a source listed with it off; never both rules at once.
func TestPromptPicturesFollowImageSearch(t *testing.T) {
	catalog := Load()
	on, off := catalog.Prompt(true), catalog.Prompt(false)
	if !strings.Contains(on, catalog.Pictures.Search) || strings.Contains(on, catalog.Pictures.Sources) {
		t.Error("image search on: the prompt does not teach described pictures alone")
	}
	if !strings.Contains(off, catalog.Pictures.Sources) || strings.Contains(off, catalog.Pictures.Search) {
		t.Error("image search off: the prompt does not teach source addresses alone")
	}
}

// A retired parameter is read but never taught: Image's old src.
func TestRetiredParametersAreNotTaught(t *testing.T) {
	prompt := Load().Prompt(true)
	if !strings.Contains(prompt, "\n<Image image?: string; alt?: string;") || strings.Contains(prompt, "src?:") {
		t.Error("Image's retired src is in the model's instructions")
	}
}
