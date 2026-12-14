package llm

import "encoding/json"

// Request is one model turn's input. It is already resolved: the context
// builder has picked the history, inlined the authorised attachments and
// assembled the tool list, so an adapter never has to ask who is calling.
type Request struct {
	// Model is the catalog id to ask for. Which endpoint and credentials serve
	// it is the adapter's configuration, not a field the caller — and certainly
	// not the model — gets to redirect.
	Model    string
	Messages []Message
	Tools    []Tool
	Options  Options
	// NativeWebSearch asks the provider to search in this request. The local
	// web_search function is never offered alongside it.
	NativeWebSearch bool

	// Session is a stable id for the conversation the request belongs to.
	// Adapters send it only where a gateway asks for one (Config.SessionHeader)
	// to route a conversation's requests together and keep its prompt cache.
	Session string

	// User is a stable, non-reversible identifier of the person the request is
	// made for, which providers ask for so that an operator's account is not
	// blamed for one user's abuse (OpenAI's
	// safety_identifier, Anthropic's metadata.user_id). It is a hash and never
	// an email or a name. Empty sends nothing; an adapter sends it only when its
	// Config says the endpoint takes it, and Gemini has no such field.
	User string
}

// Tool is a definition the model may ask for. Being listed here is visibility,
// not permission: the registry decides what exists, and execution re-checks the
// name, the arguments and the ownership of everything they point at.
type Tool struct {
	Name        string
	Description string

	// Parameters is a JSON Schema object, kept raw because it travels to the
	// provider untouched. The schema that actually validates a call lives with
	// the tool implementation, where execution is authorised.
	Parameters json.RawMessage
}

// ToolChoice constrains whether the model may call a tool this turn.
type ToolChoice string

const (
	// ToolChoiceAuto is the zero value: let the model decide.
	ToolChoiceAuto     ToolChoice = ""
	ToolChoiceNone     ToolChoice = "none"
	ToolChoiceRequired ToolChoice = "required"
)

// ReasoningEffort is how hard a reasoning model should think. The catalog says
// which values a model accepts; sending one it does not know is a request error,
// not something to paper over.
type ReasoningEffort string

// The levels any provider uses, lowest to highest. A model accepts its own
// subset, which the catalogue lists (models.dev `reasoning_options`); `none`
// is an explicit off where a provider has one.
const (
	EffortNone    ReasoningEffort = "none"
	EffortMinimal ReasoningEffort = "minimal"
	EffortLow     ReasoningEffort = "low"
	EffortMedium  ReasoningEffort = "medium"
	EffortHigh    ReasoningEffort = "high"
	EffortXHigh   ReasoningEffort = "xhigh"
	EffortMax     ReasoningEffort = "max"
)

// ReasoningOptions asks for thinking in one of the two ways providers offer
// it. Models of one generation take an effort level, models of another a
// token budget, and sending the wrong one is a rejected request, so the
// caller — which has the catalogue — picks; an adapter translates exactly what
// it is given and never converts one into the other.
type ReasoningOptions struct {
	// Effort is a level the model accepts.
	Effort ReasoningEffort
	// Budget is a thinking budget in tokens, for models controlled that way.
	// Ignored when Effort is set.
	Budget int
}

// Options are what a caller may ask of one request beyond its content.
// Sampling (temperature, top_p) is left at each provider's default.
type Options struct {
	// MaxTokens is nil to leave the provider's default alone.
	MaxTokens  *int
	ToolChoice ToolChoice

	// Reasoning is nil when the caller has no opinion, which is not the same as
	// asking a reasoning model to stop thinking.
	Reasoning *ReasoningOptions
}
