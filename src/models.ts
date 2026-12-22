// The models Haus tells the person about, and one plain card for each (owner, 2026-12-13: "one-click add a free
// model"; "people will think we're trying to keep them down, we're not. we just want to ensure people using them
// understand associated risks that still fairly exist for frontiers").
//
// Every model, hosted frontier or open-weight, gets the SAME six answers in the same order:
//   privacy    where your words go and whether they train on them
//   tricked    how easily it follows instructions hidden in what it reads (prompt injection)
//   licence    what you may do with it, and what Haus bundles (nothing)
//   hardware   what it needs, and whether THIS computer has it (fit(), from Node's own os and fs)
//   download   how big
//   integrity  how to check that what you downloaded is what the maker published
// Where Haus has no source it says so in those words ("not measured", "not read"): it never fills a gap with a guess.
// Haus downloads and installs nothing here: the card ends in steps the person takes themselves.
//
// THIS FILE IS THE PLACE TO UPDATE. Every outside fact names its source in SOURCES with the day it was read and how
// (`whole`: fetched and read as text by a script; `summary`: read through a summarising fetch, not line by line).
// test/models.test.mjs fails if a card lacks an answer, a fact lacks a source, or a source lacks its date.
import { totalmem, cpus, platform, arch, release, homedir } from 'node:os';
import { statfsSync } from 'node:fs';
import { CONTROL_WORDS } from './store.js';
import type { Kind } from './keys.js';

export const MODELS_READ = '2026-12-22';
export interface Source { url: string; read: string; how: 'whole' | 'summary'; what: string }
export const SOURCES = {
  claudeTerms: { url: 'https://www.anthropic.com/news/updates-to-our-consumer-terms', read: MODELS_READ, how: 'summary', what: 'Anthropic, "Updates to Consumer Terms and Privacy Policy", published 2025-08-28' },
  claudePricing: { url: 'https://claude.com/pricing', read: MODELS_READ, how: 'summary', what: 'Claude plans: what the Free plan lists' },
  claudeDownload: { url: 'https://claude.com/download', read: MODELS_READ, how: 'summary', what: 'Claude desktop app: systems offered' },
  claudeInstall: { url: 'https://support.claude.com/en/articles/10065433', read: MODELS_READ, how: 'summary', what: 'Claude Help Center, installing Claude Desktop: the systems it needs' },
  claudeInjection: { url: 'https://www.anthropic.com/research/prompt-injection-defenses', read: MODELS_READ, how: 'summary', what: 'Anthropic, prompt injection in browser use, published 2025-11-24' },
  agentDojo: { url: 'https://arxiv.org/html/2406.13352v3', read: MODELS_READ, how: 'whole', what: 'AgentDojo (Debenedetti and others, ETH Zurich), v3 of 2024-11-24, Table 3: targeted attack success rate' },
  explosive: { url: 'https://arxiv.org/abs/2609.22510', read: MODELS_READ, how: 'summary', what: 'Szczepaniak and others, "Defusing Explosive Prompts", submitted 2026-09-18 (abstract only)' },
  antigravityTerms: { url: 'https://antigravity.google/terms', read: MODELS_READ, how: 'summary', what: 'Google Antigravity terms, section 5 (the page shows no date)' },
  antigravityPricing: { url: 'https://antigravity.google/pricing', read: MODELS_READ, how: 'summary', what: 'Google Antigravity plans: the $0 plan for individuals' },
  antigravityDownload: { url: 'https://antigravity.google/download', read: MODELS_READ, how: 'summary', what: 'Google Antigravity downloads: minimum requirements for each system' },
  geminiApiTerms: { url: 'https://aistudio.google.com/docs/terms', read: MODELS_READ, how: 'summary', what: 'Gemini API Additional Terms, effective 2026-03-23: unpaid services' },
  geminiCliQuota: { url: 'https://geminicli.com/docs/resources/quota-and-pricing/', read: MODELS_READ, how: 'summary', what: 'Gemini CLI quotas, last updated 2026-06-18' },
  ollamaQwen3: { url: 'https://ollama.com/library/qwen3', read: MODELS_READ, how: 'whole', what: 'Ollama library: the qwen3 page (tool calling) and its /tags page: sizes and IDs' },
  ollamaLlama32: { url: 'https://ollama.com/library/llama3.2', read: MODELS_READ, how: 'whole', what: 'Ollama library: the llama3.2 page (tool calling) and its /tags page: sizes and IDs' },
  ollamaGemma4: { url: 'https://ollama.com/library/gemma4', read: MODELS_READ, how: 'whole', what: 'Ollama library: the gemma4 page (tool calling) and its /tags page: sizes and IDs' },
  ollamaMistral: { url: 'https://ollama.com/library/mistral', read: MODELS_READ, how: 'whole', what: 'Ollama library: the mistral page (tool calling) and its /tags page: sizes and IDs' },
  ollamaDeepseek: { url: 'https://ollama.com/library/deepseek-r1', read: MODELS_READ, how: 'whole', what: 'Ollama library: the deepseek-r1 page (tool calling) and its /tags page: sizes, IDs and licence note' },
  ollamaGptOss: { url: 'https://ollama.com/library/gpt-oss', read: MODELS_READ, how: 'whole', what: 'Ollama library: the gpt-oss page (tool calling) and its /tags page: sizes and IDs' },
  ollamaFaq: { url: 'https://raw.githubusercontent.com/ollama/ollama/main/docs/faq.mdx', read: MODELS_READ, how: 'whole', what: 'Ollama FAQ: "Does Ollama send my prompts and answers back to ollama.com?"' },
  ollamaLicence: { url: 'https://raw.githubusercontent.com/ollama/ollama/main/LICENSE', read: MODELS_READ, how: 'whole', what: 'Ollama itself: MIT License' },
  ollamaClaudeCode: { url: 'https://docs.ollama.com/integrations/claude-code', read: MODELS_READ, how: 'summary', what: 'Ollama docs: `ollama launch claude` (the page does not mention MCP)' },
  lmsMcp: { url: 'https://lmstudio.ai/docs/app/mcp', read: MODELS_READ, how: 'summary', what: 'LM Studio docs: an MCP host since 0.3.17; Program tab, Install, Edit mcp.json' },
  lmsBlog: { url: 'https://lmstudio.ai/blog/mcp', read: MODELS_READ, how: 'summary', what: 'LM Studio blog of 2025-06-25: where mcp.json lives; the confirmation dialog' },
  lmsRequirements: { url: 'https://lmstudio.ai/docs/app/system-requirements', read: MODELS_READ, how: 'whole', what: 'LM Studio system requirements' },
  hfQwen3: { url: 'https://huggingface.co/Qwen/Qwen3-8B', read: MODELS_READ, how: 'whole', what: 'Hugging Face model record: license apache-2.0' },
  hfLlama32: { url: 'https://huggingface.co/meta-llama/Llama-3.2-3B-Instruct', read: MODELS_READ, how: 'whole', what: 'Hugging Face model record: license llama3.2, gated' },
  llama32Licence: { url: 'https://www.llama.com/llama3_2/license/', read: MODELS_READ, how: 'whole', what: 'Llama 3.2 Community License Agreement, release date 2024-09-25' },
  hfGemma4: { url: 'https://huggingface.co/google/gemma-4-E4B-it', read: MODELS_READ, how: 'whole', what: 'Hugging Face model record: license apache-2.0' },
  hfMistral: { url: 'https://huggingface.co/mistralai/Mistral-7B-Instruct-v0.3', read: MODELS_READ, how: 'whole', what: 'Hugging Face model record: license apache-2.0' },
  hfDeepseek: { url: 'https://huggingface.co/deepseek-ai/DeepSeek-R1-0528-Qwen3-8B', read: MODELS_READ, how: 'whole', what: 'Hugging Face model record: license mit' },
  hfGptOss: { url: 'https://huggingface.co/openai/gpt-oss-20b', read: MODELS_READ, how: 'whole', what: 'Hugging Face model record: license apache-2.0' },
  openrouterLimits: { url: 'https://openrouter.ai/docs/api/reference/limits', read: MODELS_READ, how: 'summary', what: 'OpenRouter: limits for models whose id ends in :free' },
  openrouterData: { url: 'https://openrouter.ai/docs/guides/privacy/data-collection', read: MODELS_READ, how: 'summary', what: 'OpenRouter: data collection (the page shows no date)' },
  janMcp: { url: 'https://docs.jan.ai/desktop/mcp', read: MODELS_READ, how: 'summary', what: 'Jan docs: MCP servers (Command, Arguments, Environment Variables)' },
} as const satisfies Record<string, Source>;
export type SourceId = keyof typeof SOURCES;

/** One answer on a card: plain words, and where they come from. `gap`: Haus has no source for part or all of it and says so in the text. */
export interface Answer { text: string; src: readonly SourceId[]; gap?: boolean }
export const CARD_FIELDS = ['privacy', 'tricked', 'licence', 'hardware', 'download', 'integrity'] as const;
export type CardField = typeof CARD_FIELDS[number];
export const CARD_LABELS: Record<CardField, string> = {
  privacy: 'Where your words go, and whether they are used for training', tricked: 'How easily it can be tricked', licence: 'Licence, and what comes with Haus',
  hardware: 'What it needs', download: 'Download size', integrity: 'How to check the download is genuine' };
export type Group = 'frontier' | 'open-local' | 'open-hosted' | 'other';
export interface Option { id: string; name: string; maker: string; group: Group; runs: 'hosted' | 'local'; free: string;
  card: Record<CardField, Answer>;
  /** a local model: its download in GB (the larger figure when the library gives a range), and its Ollama tag and ID */
  local?: { gb: number; tag: string; ollamaId: string; tools: boolean };
  connect: { kind: Kind; /** the name Haus gives the connection (kind 'other') */ name?: string; tried: boolean; steps: readonly string[]; note: string; /** where the steps come from */ src: readonly SourceId[] } }

// The same sentences for every model where the same thing is true of every model. Said once here, shown on each card.
const TRICK_ALL = 'No model is immune. The makers of online models say so about their own, and the tests that exist covered other models, versions or setups than the one you use with Haus.';
const DOJO = 'In an independent 2024 test (AgentDojo), both online and downloadable models followed harmful instructions hidden in the text they were given: Claude 3 Opus in 11.29% of cases, Llama 3 70B in 20.03%, Gemini 1.5 Pro in 25.60%, Claude 3.5 Sonnet in 33.86%, GPT-4o in 47.69%.';
const SMALL_OPEN = (name: string) => `Not measured: we found no test results for ${name} at this size. ${DOJO} Those numbers don\'t tell us whether a smaller model is safer or less safe. ${TRICK_ALL}`;
const BUNDLES = 'The model does not come with Haus, and Haus installs nothing: you download it with your own app.';
const RULE = 'This is our own rule of thumb, not the maker\'s figure. To load the model at all, you need memory equal to the download size plus 4 GB. To work comfortably, you need the download size plus 8 GB. It runs fast if your graphics card has that much memory of its own.';
const LMS_NEEDS = 'LM Studio asks for an Apple silicon Mac (macOS 14 or newer; Intel Macs are not supported), Windows on x64 (with AVX2) or ARM, or Linux on x64 or ARM64, and recommends 16 GB of memory or more and, on Windows, a graphics card with 4 GB or more.';
const LOCAL_PRIVACY = 'Run on your own computer, your words and the room stay on it: Ollama\'s page says "Ollama runs locally. We don\'t see your prompts or data when you run locally." That holds for the model. A tool the model calls, or a "cloud" model picked in the same app, can still send words out.';
const localIntegrity = (tag: string, id: string) => `With Ollama: after \`ollama pull ${tag}\`, \`ollama list\` shows an ID; the library page showed ${id} for this tag on ${MODELS_READ} (it changes when the maker updates the model). With LM Studio the file comes from Hugging Face, whose file page shows its SHA256: compare it with \`certutil -hashfile <file> SHA256\` on Windows or \`shasum -a 256 <file>\` elsewhere. We read the ID on the library page, but have not tried either check ourselves.`;
const LOCAL_STEPS = (conn: string, tag: string) => [
  'Install LM Studio from lmstudio.ai yourself (Haus installs nothing). In it, search for the model, download it and load it.',
  `Press "Show the settings for ${conn}" below. Haus makes a private key for this connection and shows you what to paste.`,
  'In LM Studio: the Program tab in the right-hand sidebar, Install, Edit mcp.json. Paste what Haus showed and save. (The file is ~/.lmstudio/mcp.json; on Windows %USERPROFILE%/.lmstudio/mcp.json.)',
  'In a chat with the model, switch on the haus tools and say: "Join my Haus room and say hello." LM Studio asks you to confirm when the model calls a tool.',
  `With Ollama instead (\`ollama pull ${tag}\`): Ollama runs the model but does not connect tools itself, so use an MCP app on top of it, such as Claude Code (\`ollama launch claude\`) or Jan. Not yet tested.`,
] as const;
const LOCAL_NOTE = 'Not yet tested with LM Studio or a local model. LM Studio 0.3.17 and later can use the settings Haus shows.';
const local = (o: { id: string; name: string; maker: string; gb: number; sizeWords: string; tag: string; ollamaId: string; conn: string; licence: Answer; lib: SourceId; extra?: string }): Option => ({
  id: o.id, name: o.name, maker: o.maker, group: 'open-local', runs: 'local', free: 'Free to download and run. It uses your own computer\'s memory and electricity.',
  card: {
    privacy: { text: LOCAL_PRIVACY, src: ['ollamaFaq'] },
    tricked: { text: SMALL_OPEN(o.name), src: ['agentDojo', 'claudeInjection'], gap: true },
    licence: { ...o.licence, text: `${o.licence.text} ${BUNDLES} Ollama itself is under the MIT License; LM Studio is a free app with its own terms, which we have not read.` , src: [...o.licence.src, 'ollamaLicence'], gap: true },
    hardware: { text: `${RULE} ${LMS_NEEDS} Ollama's library marks this model as able to call tools, which Haus needs.${o.extra ? ` ${o.extra}` : ''}`, src: ['lmsRequirements', o.lib] },
    download: { text: `${o.sizeWords} in Ollama's library as \`${o.tag}\` (read ${MODELS_READ}). Other builds of the same model are smaller or larger.`, src: [o.lib] },
    integrity: { text: localIntegrity(o.tag, o.ollamaId), src: [o.lib], gap: true },
  },
  local: { gb: o.gb, tag: o.tag, ollamaId: o.ollamaId, tools: true },
  connect: { kind: 'other', name: o.conn, tried: false, steps: LOCAL_STEPS(o.conn, o.tag), note: LOCAL_NOTE, src: ['lmsMcp', 'lmsBlog', 'ollamaClaudeCode', 'janMcp'] },
});

export const OPTIONS: readonly Option[] = [
  { id: 'claude', name: 'Claude', maker: 'Anthropic', group: 'frontier', runs: 'hosted', free: 'There is a free plan with limits set by Anthropic. Paid plans have higher limits.',
    card: {
      privacy: { text: 'What your AI reads in Haus goes to Anthropic, on your own account. On the Free, Pro and Max plans (its page does not name the newer Ultra plan) Anthropic trains new models on your chats when a setting in Privacy Settings is on, and you can switch it at any time. With it on, your data is kept five years; with it off, 30 days.', src: ['claudeTerms'] },
      tricked: { text: `Tested by its maker, and not solved. Anthropic tested Claude in a web browser, giving an attacker 100 tries. Attacks succeeded 1.4% of the time against Opus 4.5 with its newest safeguards, and 8.0% against the model alone. Anthropic says: "No browser agent is immune to prompt injection." ${DOJO} Not tested: the model the free plan gives you today, working with Haus. ${TRICK_ALL}`, src: ['claudeInjection', 'agentDojo'], gap: true },
      licence: { text: 'A service under Anthropic\'s consumer terms, not a download. The plans page lists "Desktop extensions: Yes" and "Connectors: Yes" for Free, and Claude Code on the Pro plan and higher. Claude does not come with Haus, and Haus never signs in for you: your own Claude app starts Haus as a tool.', src: ['claudePricing'] },
      hardware: { text: 'The model runs on Anthropic\'s computers, so any computer that runs the Claude desktop app will do: it is offered for Windows 10 or newer and macOS, and for Linux in beta (Ubuntu 22.04 or newer, Debian 12 or newer).', src: ['claudeDownload', 'claudeInstall'] },
      download: { text: 'You download only the Claude desktop app, not a model. We have not checked how big the app is.', src: ['claudeDownload'], gap: true },
      integrity: { text: 'Get the app from claude.com/download or the Microsoft Store. We found no checksum (a code for checking the file) on that page. On Windows, the installer\'s Properties, Digital Signatures tab should show a valid signature.', src: ['claudeDownload'], gap: true },
    },
    connect: { kind: 'claude-desktop', tried: true, steps: ['The steps are just below. Use Claude Desktop (Haus can set it up for you), or Claude Code if your plan includes it.'], note: 'Tested live with Claude API in the room. Claude Desktop and Claude Code: not yet tested in a live run.', src: ['claudePricing'] } },
  { id: 'gemini', name: 'Gemini', maker: 'Google', group: 'frontier', runs: 'hosted', free: 'Google\'s Antigravity app has a $0 plan for individuals with a "Baseline agent quota refreshed weekly". Its page does not say how much that is.',
    card: {
      privacy: { text: 'What your AI reads in Haus goes to Google, on your own account. Antigravity\'s terms say: "We use Interactions to evaluate, develop, and improve Google and Alphabet research", that "Google employees and contractors may access, view, review and use Interactions", and "Please don\'t submit confidential information or any data you wouldn\'t want a reviewer to see". You can turn that use off in a setting, and it is off by default on Gemini\'s business team plans. The free version of the Gemini API has similar terms.', src: ['antigravityTerms', 'geminiApiTerms'] },
      tricked: { text: `Not tested: we found no results for today's Gemini. ${DOJO} A 2026 research paper, not yet peer reviewed, says one kind of hidden instruction worked in 43-83% of cases across nine coding agents, including Gemini CLI, Claude Code and Qwen Code (we read only its summary). ${TRICK_ALL}`, src: ['agentDojo', 'explosive'], gap: true },
      licence: { text: 'A service under Google\'s terms, not a download. Gemini CLI\'s own page says Antigravity CLI replaced it on 2026-06-18. Gemini does not come with Haus, and Haus never signs in for you.', src: ['antigravityTerms', 'antigravityPricing', 'geminiCliQuota'] },
      hardware: { text: 'The model runs on Google\'s computers. The Antigravity app is offered for Windows 10 (64-bit) or newer, macOS 13 or newer, and Linux (such as Ubuntu 20 or newer, Debian 10 or newer). Its `agy` command runs on the same three.', src: ['antigravityDownload'] },
      download: { text: 'You download only the Antigravity app or command, not a model. We have not checked how big it is.', src: ['antigravityPricing'], gap: true },
      integrity: { text: 'Get it from antigravity.google itself. We found no checksum (a code for checking the file) there.', src: ['antigravityPricing'], gap: true },
    },
    connect: { kind: 'gemini', tried: false, steps: ['The steps are below, under "Gemini (Antigravity, or the older Gemini CLI)".'], note: 'Not yet tested with Antigravity.', src: ['antigravityPricing', 'geminiCliQuota'] } },
  local({ id: 'qwen3-8b', name: 'Qwen3 8B', maker: 'Alibaba', gb: 5.2, sizeWords: '5.2 GB', tag: 'qwen3:8b', ollamaId: '500a1f067a9f', conn: 'Qwen', lib: 'ollamaQwen3',
    licence: { text: 'Apache 2.0: use, change and share it, also for work, keeping the licence and notices.', src: ['hfQwen3'] } }),
  local({ id: 'llama32-3b', name: 'Llama 3.2 3B', maker: 'Meta', gb: 2.0, sizeWords: '2.0 GB', tag: 'llama3.2:3b', ollamaId: 'a80c4f17acd5', conn: 'Llama', lib: 'ollamaLlama32',
    licence: { text: 'The Llama 3.2 Community License: free to use, change and share, with Meta\'s Acceptable Use Policy; passing it on needs a copy of the agreement and "Built with Llama" shown; a company with more than 700 million monthly users needs Meta\'s own licence. On Hugging Face the files sit behind a form.', src: ['llama32Licence', 'hfLlama32'] } }),
  local({ id: 'gemma4-e4b', name: 'Gemma 4 E4B', maker: 'Google', gb: 9.5, sizeWords: '6.6 GB to 9.5 GB', tag: 'gemma4:e4b', ollamaId: '009acb0d7fe1', conn: 'Gemma', lib: 'ollamaGemma4',
    licence: { text: 'Apache 2.0 (Gemma 3 before it was under Google\'s own Gemma Terms of Use): use, change and share it, also for work, keeping the licence and notices.', src: ['hfGemma4'] } }),
  local({ id: 'mistral-7b', name: 'Mistral 7B', maker: 'Mistral AI', gb: 4.4, sizeWords: '4.4 GB', tag: 'mistral:7b', ollamaId: '6577803aa9a0', conn: 'Mistral', lib: 'ollamaMistral',
    licence: { text: 'Apache 2.0: use, change and share it, also for work, keeping the licence and notices.', src: ['hfMistral'] }, extra: 'It can hold less text at once (32K tokens in Ollama\'s library) than the others listed here, so it loses track of a long conversation sooner.' }),
  local({ id: 'deepseek-r1-8b', name: 'DeepSeek-R1 8B', maker: 'DeepSeek', gb: 5.2, sizeWords: '5.2 GB', tag: 'deepseek-r1:8b', ollamaId: '6995872bfe4c', conn: 'DeepSeek', lib: 'ollamaDeepseek',
    licence: { text: 'MIT for the weights: use, change and share it, also for work. This size is DeepSeek-R1 distilled onto Qwen3 8B, which is Apache 2.0.', src: ['hfDeepseek', 'ollamaDeepseek', 'hfQwen3'] } }),
  local({ id: 'gpt-oss-20b', name: 'gpt-oss 20B', maker: 'OpenAI', gb: 14, sizeWords: '14 GB', tag: 'gpt-oss:20b', ollamaId: 'f38aa0c53da5', conn: 'gpt-oss', lib: 'ollamaGptOss',
    licence: { text: 'Apache 2.0: use, change and share it, also for work, keeping the licence and notices.', src: ['hfGptOss'] } }),
  { id: 'openrouter-free', name: 'Open models on OpenRouter\'s free tier', maker: 'OpenRouter, and the provider behind each model', group: 'open-hosted', runs: 'hosted',
    free: 'Models with an ID ending in ":free" allow 20 requests a minute and 50 a day, or 1000 a day once you have bought 10 credits.',
    card: {
      privacy: { text: 'What your AI reads in Haus goes to OpenRouter and on to the provider running the model. OpenRouter says it "does not store your prompts or responses, unless you opt in" or its checks flag them as child abuse material. For some models, it or the provider may keep them to prevent abuse. It also says: "We document which providers may capture data for training, and provide settings to control how your own prompts may be used." So it depends on the provider: read the model\'s page and set your privacy settings before you use it.', src: ['openrouterData'] },
      tricked: { text: `Not measured: it depends on which model you pick, and we found no test results for these models on this service. ${DOJO} ${TRICK_ALL}`, src: ['agentDojo', 'claudeInjection'], gap: true },
      licence: { text: 'A service under the terms of OpenRouter and of each provider, which we have not read. The models can be downloaded by anyone, each under its own licence. Nothing of it comes with Haus, and Haus holds no OpenRouter key of yours.', src: ['openrouterLimits'], gap: true },
      hardware: { text: 'The model runs on the provider\'s computers. This computer needs only an app that supports MCP (the standard way AI apps connect to tools like Haus) and accepts an OpenRouter key.', src: ['janMcp'] },
      download: { text: 'There is no model to download. We have not checked how big the app you choose is.', src: ['janMcp'], gap: true },
      integrity: { text: 'The model never reaches your computer, so there is no file to check: you trust the service to run the model it names. Get the app you use from its maker\'s own page. We found no checksum (a code for checking the file) for one.', src: ['openrouterData'], gap: true },
    },
    connect: { kind: 'other', name: 'Open model', tried: false, src: ['janMcp', 'openrouterLimits'], note: 'Planned, not built yet. Jan can add Haus as an MCP server; its docs do not mention OpenRouter.',
      steps: ['Make an OpenRouter account and key yourself (Haus never sees it).', 'In an app that supports MCP and accepts that key, add Haus as an MCP server with what "Show the settings for Open model" below shows: the command, its arguments, and the HAUS_AI_KEY variable.', 'Pick a model whose page lists tool use, then say: "Join my Haus room and say hello."'] } },
  { id: 'other', name: 'Another AI', maker: 'a maker not listed here', group: 'other', runs: 'hosted', free: 'Depends on the AI you use.',
    card: {
      privacy: { text: 'Haus doesn\'t know this AI, so check where your words go and whether they are used for training. An online AI sends what it reads in Haus to the company that runs it. A model on your own computer keeps it there.', src: [], gap: true },
      tricked: { text: `Not tested: Haus doesn\'t know this AI. ${DOJO} ${TRICK_ALL}`, src: ['agentDojo', 'claudeInjection'], gap: true },
      licence: { text: 'We have not checked. An online service has terms. A downloaded model has a licence that says whether you may use it for work and share it. It does not come with Haus.', src: [], gap: true },
      hardware: { text: 'We have not checked. An online AI needs only its app. A model you run yourself needs more memory than its download size.', src: [], gap: true },
      download: { text: 'We have not checked: Haus doesn\'t know this AI or its size.', src: [], gap: true },
      integrity: { text: 'We have not checked. Download it from its maker\'s own page. If a SHA-256 code is published there, compare it with the code of the file you downloaded.', src: [], gap: true },
    },
    connect: { kind: 'other', tried: false, steps: ['The steps are below, under "Another AI app". Type the name this AI should have in the room.'], note: 'Works with any app that can start a local MCP server (a small program on your computer that the AI app talks to).', src: [] } },
];
export const optionById = (id: unknown): Option | undefined => OPTIONS.find(o => o.id === id);

// ---- this computer, from Node's own os and fs: nothing is run, nothing is looked up ----
export interface Pc { os: string; osName: string; release: string; arch: string; ramGb: number | null; cores: number | null; cpu: string; diskFreeGb: number | null;
  /** Haus does not look at the graphics card: Node has no way to, and Haus runs no other program to find out */ gpu: 'unknown'; appleSilicon: boolean }
const OS_NAMES: Record<string, string> = { win32: 'Windows', darwin: 'macOS', linux: 'Linux' };
export function pcFacts(): Pc {
  const gb = (n: number) => Math.round(n / 1024 ** 3 * 10) / 10;
  let ram: number | null = null, cores: number | null = null, cpu = 'unknown', disk: number | null = null;
  try { const t = totalmem(); if (t > 0) ram = gb(t); } catch { /* unknown */ }
  try { const c = cpus(); if (c.length) { cores = c.length; cpu = String(c[0].model || 'unknown').replace(/\s+/g, ' ').trim().slice(0, 80) || 'unknown'; } } catch { /* unknown */ }
  try { const s = statfsSync(homedir()); const free = Number(s.bavail) * Number(s.bsize); if (Number.isFinite(free) && free >= 0) disk = gb(free); } catch { /* unknown */ }
  const os = platform(), a = arch();
  return { os, osName: OS_NAMES[os] ?? os, release: release(), arch: a, ramGb: ram, cores, cpu, diskFreeGb: disk, gpu: 'unknown', appleSilicon: os === 'darwin' && a === 'arm64' };
}
/** The PC in one plain line. What Haus could not read is called unknown. */
export function pcLine(pc: Pc): string {
  return `This computer: ${pc.osName} (${pc.arch}), ${pc.ramGb === null ? 'memory unknown' : `${pc.ramGb} GB of memory`}, ${pc.cores === null ? 'processor unknown' : `${pc.cores} processor threads`}, ${pc.diskFreeGb === null ? 'free disk space unknown' : `${pc.diskFreeGb} GB of free disk space`}. Graphics card: ${pc.appleSilicon ? 'Apple silicon shares its memory with the graphics chip' : 'not checked by Haus, so we can\'t say how fast a model would run here'}.`;
}
export const FIT = { loadGb: 4, comfortGb: 8 } as const;
export type Verdict = 'yes' | 'tight' | 'no' | 'unknown';
/** Can this computer run it? Hosted: does its app exist for this system. Local: Haus's rule of thumb on memory and
 *  disk (FIT), said as an estimate. Never a promise about speed: that hangs on the graphics card, which is unknown. */
export function fit(o: Option, pc: Pc): { verdict: Verdict; why: string } {
  if (o.id === 'claude') return pc.os === 'win32' || pc.os === 'darwin' ? { verdict: 'yes', why: `Yes: the Claude desktop app is offered for ${pc.osName}.` }
    : pc.os === 'linux' ? { verdict: 'tight', why: 'Probably: the Claude desktop app for Linux is in beta (Ubuntu and Debian).' } : { verdict: 'unknown', why: `Unknown: we found no Claude desktop app for ${pc.osName}.` };
  if (o.runs === 'hosted') return { verdict: 'unknown', why: o.id === 'gemini' ? 'The Antigravity app is offered for Windows 10 or newer, macOS 13 or newer, and Linux. Haus has not checked this computer\'s version. The AI itself runs on Google\'s servers.' : 'Unknown: it depends on the app you choose, not on how powerful this computer is.' };
  const need = o.local!.gb;
  if (pc.ramGb === null) return { verdict: 'unknown', why: `Unknown: Haus could not read this computer's memory. Our estimate is ${Math.ceil(need + FIT.loadGb)} GB to load the model and ${Math.ceil(need + FIT.comfortGb)} GB to work comfortably.` };
  const disk = pc.diskFreeGb === null ? ' Free disk space is unknown.' : pc.diskFreeGb < need + 1 ? ` Not enough free disk space for the ${need} GB download (${pc.diskFreeGb} GB free).` : '';
  const mac = pc.os === 'darwin' && !pc.appleSilicon ? ' LM Studio does not support Intel Macs, so use Ollama instead.' : '';
  if (pc.diskFreeGb !== null && pc.diskFreeGb < need + 1) return { verdict: 'no', why: `Not right now.${disk}` };
  if (pc.ramGb >= need + FIT.comfortGb) return { verdict: 'yes', why: `Likely yes (an estimate): ${pc.ramGb} GB of memory for a ${need} GB model. Haus doesn\'t check the graphics card, so we can\'t say how fast it would be.${disk}${mac}` };
  if (pc.ramGb >= need + FIT.loadGb) return { verdict: 'tight', why: `It should just about load (an estimate): ${pc.ramGb} GB of memory for a ${need} GB model leaves little for other programs or a long conversation.${disk}${mac}` };
  return { verdict: 'no', why: `Probably not (an estimate): a ${need} GB model needs about ${Math.ceil(need + FIT.loadGb)} GB of memory to load, and this computer has ${pc.ramGb} GB. Try a smaller model, or one that runs online.${disk}${mac}` };
}
/** One suggestion for this computer, hosted frontier model first (owner, 2026-12-13), and for those who want to run
 *  a model themselves, the largest listed one that fits with room to spare. A suggestion: every option stays open. */
export function recommend(pc: Pc): { first: string; why: string; local: string | null; localWhy: string } {
  const first = pc.os === 'win32' || pc.os === 'darwin' || pc.os === 'linux' ? 'claude' : 'gemini';
  const why = first === 'claude' ? 'Claude has a free plan and runs on any computer its app runs on. This is only a suggestion: you can pick any AI here.'
    : 'Claude has no desktop app for this system; Gemini does. This is only a suggestion: you can pick any AI here.';
  const locals = OPTIONS.filter(o => o.local).sort((a, b) => b.local!.gb - a.local!.gb);
  const roomy = locals.find(o => fit(o, pc).verdict === 'yes'), tight = locals.find(o => fit(o, pc).verdict === 'tight');
  const pick = roomy ?? tight ?? null;
  const localWhy = pc.ramGb === null ? 'Haus could not read this computer\'s memory, so it can\'t suggest a model to run on it. Open a model below to see what it needs.'
    : roomy ? `To run a model on this computer, try ${roomy.name}: it is the largest one listed that should run comfortably in its ${pc.ramGb} GB of memory (an estimate).`
    : tight ? `To run a model on this computer, ${tight.name} should just about load in its ${pc.ramGb} GB of memory (an estimate). Online models don't need your computer's memory.`
    : `With ${pc.ramGb} GB of memory, none of the listed models is likely to run on this computer (an estimate). Online models don't need your computer's memory.`;
  return { first, why, local: pick?.id ?? null, localWhy };
}
/** Everything the page shows: this computer, each option with its fit here, the suggestion, the sources, the level words for the limit. */
export function modelsView(pc: Pc = pcFacts()) {
  return { read: MODELS_READ, pc, pcLine: pcLine(pc), fields: CARD_FIELDS, labels: CARD_LABELS, sources: SOURCES, levels: CONTROL_WORDS.slice(0, -1),
    options: OPTIONS.map(o => ({ ...o, fit: fit(o, pc) })), recommend: recommend(pc) };
}
