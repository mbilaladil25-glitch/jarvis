// Static descriptions of the live tools that JARVIS can run.
// The tool database copies this catalog on startup and keeps per-tool state.
export const TOOL_CATALOG = Object.freeze([
  Object.freeze({
    name: 'weather',
    title: 'Live weather',
    summary: 'current weather and a 3-day forecast for a city',
    description: 'Current conditions and a 3-day forecast for a city from Open-Meteo. Weather replies come straight from the data.',
    commands: Object.freeze(['/weather <city>', '/forecast <city>']),
    examples: Object.freeze(["What's the weather in London?"]),
    source: 'Open-Meteo',
    network: true,
  }),
  Object.freeze({
    name: 'news',
    title: 'Live news',
    summary: 'latest headlines on a topic',
    description: 'Latest headlines on a topic from Google News RSS, with Bing RSS as a fallback.',
    commands: Object.freeze(['/news [topic]']),
    examples: Object.freeze(['latest news on SpaceX']),
    source: 'Google News RSS',
    network: true,
  }),
  Object.freeze({
    name: 'search',
    title: 'Web search',
    summary: 'Wikipedia plus recent news results',
    description: 'Search Wikipedia and recent news for a short set of sourced results.',
    commands: Object.freeze(['/search <query>', '/web <query>']),
    examples: Object.freeze(['search for quantum computing']),
    source: 'Wikipedia + Google News',
    network: true,
  }),
  Object.freeze({
    name: 'read_url',
    title: 'Read link',
    summary: 'read a public web page',
    description: 'Read a public web page and pass its text to the model. Private IPs and unsafe redirects are blocked.',
    commands: Object.freeze(['/read <url>', '/summarize <url>']),
    examples: Object.freeze(['summarize https://example.com']),
    source: 'Public web pages',
    network: true,
  }),
  Object.freeze({
    name: 'calc',
    title: 'Calculator',
    summary: 'safe arithmetic and percentages',
    description: 'Evaluate a safe arithmetic expression with parentheses, powers and percentages.',
    commands: Object.freeze(['/calc <expression>', '/math <expression>']),
    examples: Object.freeze(['/calc (12 * 7) + 3', 'what is 15% of 240']),
    source: 'In-house parser',
    network: false,
  }),
  Object.freeze({
    name: 'time',
    title: 'Local time',
    summary: 'current time for a city or timezone',
    description: 'Get the current date and time for a city or timezone.',
    commands: Object.freeze(['/time <place>']),
    examples: Object.freeze(['what time is it in Cairo?']),
    source: 'Open-Meteo geocoding + IANA timezone',
    network: true,
  }),
  Object.freeze({
    name: 'notes',
    title: 'Notes',
    summary: 'save, search and delete server-side notes',
    description: 'Keep short notes in the server-side personal store. The model can list, search, add and delete notes; deletes wait for user confirmation.',
    commands: Object.freeze(['/note <text>', '/notes']),
    examples: Object.freeze(['save a note: buy milk', 'what are my notes?']),
    source: 'Local SQLite personal store',
    network: false,
  }),
  Object.freeze({
    name: 'reminders',
    title: 'Reminders',
    summary: 'create, list and complete reminders',
    description: 'Create timed reminders in the server-side personal store. Due reminders are announced in chat and in the console.',
    commands: Object.freeze(['/reminders']),
    examples: Object.freeze(['remind me in 10 minutes to check the oven', 'what reminders do I have?']),
    source: 'Local SQLite personal store',
    network: false,
  }),
  Object.freeze({
    name: 'memory',
    title: 'Memory',
    summary: 'remember and forget long-term facts',
    description: 'Long-term facts about the user stored on the server. Saved facts are added to every chat prompt; removing or clearing them waits for user confirmation.',
    commands: Object.freeze(['/remember <fact>', '/memory']),
    examples: Object.freeze(['remember that I prefer tea', 'forget that I prefer tea']),
    source: 'Local SQLite personal store',
    network: false,
  }),
]);

export const TOOL_NAMES = Object.freeze(TOOL_CATALOG.map((tool) => tool.name));

const BY_NAME = new Map(TOOL_CATALOG.map((tool) => [tool.name, tool]));

export function getToolDefinition(name) {
  return BY_NAME.get(String(name || '')) || null;
}

export function isKnownTool(name) {
  return BY_NAME.has(String(name || ''));
}
