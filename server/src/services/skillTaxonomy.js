/**
 * Extensible skill taxonomy.
 *
 * Each entry has one canonical display label and a list of normalised aliases.
 * Adding a new skill (or a new spelling of an existing one) only requires a
 * change here; matching, extraction and ranking all read from this table.
 *
 * `caseSensitive` aliases are only matched with their original capitalisation
 * and word boundaries. They are used for short, ambiguous names such as Go.
 */
const SKILL_DEFINITIONS = [
  { canonical: 'JavaScript', aliases: ['javascript', 'js', 'ecmascript', 'es6', 'vanilla js'] },
  { canonical: 'TypeScript', aliases: ['typescript', 'ts'] },
  { canonical: 'React.js', aliases: ['react js', 'reactjs', 'react', 'react.js'] },
  { canonical: 'React Native', aliases: ['react native'] },
  { canonical: 'Node.js', aliases: ['node js', 'nodejs', 'node', 'node.js'] },
  { canonical: 'Express.js', aliases: ['express js', 'expressjs', 'express', 'express.js'] },
  { canonical: 'Next.js', aliases: ['next js', 'nextjs', 'next.js'] },
  { canonical: 'NestJS', aliases: ['nest js', 'nestjs'] },
  { canonical: 'Vue.js', aliases: ['vue js', 'vuejs', 'vue', 'vue.js'] },
  { canonical: 'Angular', aliases: ['angular', 'angularjs'] },
  { canonical: 'Svelte', aliases: ['svelte'] },
  { canonical: 'jQuery', aliases: ['jquery'] },
  { canonical: 'HTML', aliases: ['html', 'html5'] },
  { canonical: 'CSS', aliases: ['css', 'css3'] },
  { canonical: 'Tailwind CSS', aliases: ['tailwind css', 'tailwindcss', 'tailwind'] },
  { canonical: 'Bootstrap', aliases: ['bootstrap'] },
  { canonical: 'Sass', aliases: ['sass', 'scss'] },
  { canonical: 'GraphQL', aliases: ['graphql'] },
  { canonical: 'REST API', aliases: ['rest api', 'restful api', 'rest services', 'restful services'] },
  { canonical: 'WebSocket', aliases: ['websocket', 'web sockets', 'websockets'] },
  { canonical: 'Microservices', aliases: ['microservices', 'micro services'] },
  { canonical: 'MVC', aliases: ['mvc', 'model view controller'] },
  {
    canonical: 'MERN Stack',
    aliases: ['mern stack', 'mern', 'mern stack developer'],
    components: ['MongoDB', 'React.js', 'Express.js', 'Node.js'],
  },

  { canonical: 'Python', aliases: ['python'] },
  { canonical: 'Java', aliases: ['java'] },
  { canonical: 'C#', aliases: ['c#', 'c sharp', 'csharp'] },
  { canonical: 'C++', aliases: ['c++', 'cpp'] },
  { canonical: 'Go', aliases: ['golang'], caseSensitive: ['Go'] },
  { canonical: 'PHP', aliases: ['php'] },
  { canonical: 'Ruby', aliases: ['ruby'] },
  { canonical: 'Swift', aliases: ['swift'] },
  { canonical: 'Kotlin', aliases: ['kotlin'] },
  { canonical: 'Dart', aliases: ['dart'] },
  { canonical: 'Rust', aliases: ['rust'] },
  { canonical: 'Scala', aliases: ['scala'] },
  { canonical: 'MATLAB', aliases: ['matlab'] },
  { canonical: 'Shell Scripting', aliases: ['shell scripting', 'bash', 'shell script'] },
  { canonical: 'PowerShell', aliases: ['powershell'] },

  { canonical: 'MongoDB', aliases: ['mongodb', 'mongo'] },
  { canonical: 'PostgreSQL', aliases: ['postgresql', 'postgres', 'psql'] },
  { canonical: 'MySQL', aliases: ['mysql'] },
  { canonical: 'SQL Server', aliases: ['sql server', 'mssql', 'microsoft sql server'] },
  { canonical: 'SQLite', aliases: ['sqlite'] },
  { canonical: 'Oracle Database', aliases: ['oracle database', 'oracle db', 'oracle'] },
  { canonical: 'Redis', aliases: ['redis'] },
  { canonical: 'Firebase', aliases: ['firebase'] },
  { canonical: 'Supabase', aliases: ['supabase'] },
  { canonical: 'SQL', aliases: ['sql'] },
  { canonical: 'Database Design', aliases: ['database design', 'data modeling', 'data modelling'] },

  { canonical: 'Django', aliases: ['django'] },
  { canonical: 'Flask', aliases: ['flask'] },
  { canonical: 'FastAPI', aliases: ['fast api', 'fastapi'] },
  { canonical: 'Spring Boot', aliases: ['spring boot', 'springboot', 'spring'] },
  { canonical: 'Laravel', aliases: ['laravel'] },
  { canonical: 'Ruby on Rails', aliases: ['ruby on rails', 'rails'] },
  { canonical: 'ASP.NET Core', aliases: [
    'asp.net core', 'asp net core', 'aspnet core', '.net core', 'net core',
    'dotnet core', '.net', 'net framework', 'dotnet', 'asp.net', 'aspnet',
  ] },
  { canonical: 'Flutter', aliases: ['flutter'] },
  { canonical: 'Android', aliases: ['android'] },
  { canonical: 'iOS', aliases: ['ios'] },

  { canonical: 'Machine Learning', aliases: ['machine learning', 'ml'] },
  { canonical: 'Deep Learning', aliases: ['deep learning'] },
  { canonical: 'Artificial Intelligence', aliases: ['artificial intelligence', 'ai'] },
  { canonical: 'Data Science', aliases: ['data science'] },
  { canonical: 'Data Analysis', aliases: ['data analysis', 'data analytics'] },
  { canonical: 'Natural Language Processing', aliases: ['natural language processing', 'nlp'] },
  { canonical: 'Computer Vision', aliases: ['computer vision'] },
  { canonical: 'TensorFlow', aliases: ['tensorflow'] },
  { canonical: 'PyTorch', aliases: ['pytorch', 'torch'] },
  { canonical: 'Keras', aliases: ['keras'] },
  { canonical: 'Scikit-learn', aliases: ['scikit learn', 'sklearn', 'scikit'] },
  { canonical: 'Pandas', aliases: ['pandas'] },
  { canonical: 'NumPy', aliases: ['numpy'] },
  { canonical: 'OpenCV', aliases: ['opencv'] },
  { canonical: 'Big Data', aliases: ['big data', 'hadoop', 'spark', 'apache spark'] },

  { canonical: 'AWS', aliases: ['aws', 'amazon web services'] },
  { canonical: 'Azure', aliases: ['azure', 'microsoft azure'] },
  { canonical: 'Google Cloud', aliases: ['google cloud', 'gcp', 'google cloud platform'] },
  { canonical: 'Docker', aliases: ['docker'] },
  { canonical: 'Kubernetes', aliases: ['kubernetes', 'k8s'] },
  { canonical: 'Terraform', aliases: ['terraform'] },
  { canonical: 'Jenkins', aliases: ['jenkins'] },
  { canonical: 'CI/CD', aliases: ['ci cd', 'continuous integration', 'continuous delivery', 'cicd'] },
  { canonical: 'Git', aliases: ['git'] },
  { canonical: 'GitHub', aliases: ['github'] },
  { canonical: 'GitLab', aliases: ['gitlab'] },
  { canonical: 'Bitbucket', aliases: ['bitbucket'] },
  { canonical: 'Linux', aliases: ['linux', 'ubuntu', 'debian'] },
  { canonical: 'Nginx', aliases: ['nginx'] },
  { canonical: 'Apache', aliases: ['apache server', 'apache http server'] },
  { canonical: 'Vercel', aliases: ['vercel'] },
  { canonical: 'Netlify', aliases: ['netlify'] },
  { canonical: 'Heroku', aliases: ['heroku'] },
  { canonical: 'Figma', aliases: ['figma'] },
  { canonical: 'Adobe XD', aliases: ['adobe xd', 'xd'] },
  { canonical: 'Photoshop', aliases: ['photoshop', 'adobe photoshop'] },
  { canonical: 'Illustrator', aliases: ['illustrator', 'adobe illustrator'] },
  { canonical: 'UI/UX Design', aliases: ['ui ux design', 'ui design', 'ux design', 'ui ux', 'user experience design'] },
  { canonical: 'Wireframing', aliases: ['wireframing', 'wireframe'] },
  { canonical: 'Prototyping', aliases: ['prototyping', 'prototype'] },

  { canonical: 'Object-Oriented Programming', aliases: ['object oriented programming', 'oop'] },
  { canonical: 'Data Structures', aliases: ['data structures'] },
  { canonical: 'Algorithms', aliases: ['algorithms', 'algorithm design'] },
  { canonical: 'Agile', aliases: ['agile'] },
  { canonical: 'Scrum', aliases: ['scrum'] },
  { canonical: 'Jira', aliases: ['jira'] },
  { canonical: 'Trello', aliases: ['trello'] },
  { canonical: 'Testing', aliases: ['unit testing', 'integration testing', 'test driven development', 'tdd', 'software testing'] },
  { canonical: 'Project Management', aliases: ['project management'] },
  {
    canonical: 'Microsoft Excel',
    aliases: ['excel', 'ms excel', 'microsoft excel', 'excel spreadsheet'],
  },
  {
    canonical: 'Microsoft PowerPoint',
    aliases: [
      'powerpoint', 'power point', 'power point presentation', 'microsoft powerpoint',
      'ppt', 'pptx',
    ],
  },
  {
    canonical: 'Microsoft Word',
    aliases: ['word', 'ms word', 'microsoft word', 'word document'],
  },
  { canonical: 'SAP', aliases: ['sap'] },
  { canonical: 'ERP', aliases: ['erp'] },
  { canonical: 'CRM', aliases: ['crm'] },
  { canonical: 'Accounting', aliases: ['accounting'] },
  { canonical: 'Finance', aliases: ['finance', 'financial analysis'] },
  { canonical: 'Recruitment', aliases: ['recruitment', 'talent acquisition'] },
  { canonical: 'Digital Marketing', aliases: ['digital marketing'] },
  { canonical: 'SEO', aliases: ['seo', 'search engine optimization'] },
  { canonical: 'Content Marketing', aliases: ['content marketing'] },
  { canonical: 'Social Media Marketing', aliases: ['social media marketing'] },
  { canonical: 'Email Marketing', aliases: ['email marketing'] },
  { canonical: 'Google Analytics', aliases: ['google analytics'] },
  { canonical: 'Sales', aliases: ['sales'] },
  { canonical: 'Customer Support', aliases: ['customer support', 'customer service'] },

  { canonical: 'Communication', aliases: ['communication', 'communication skills'] },
  { canonical: 'Leadership', aliases: ['leadership'] },
  { canonical: 'Teamwork', aliases: ['teamwork', 'teamwork skills', 'collaboration'] },
  { canonical: 'Problem Solving', aliases: ['problem solving', 'problem-solving'] },
  { canonical: 'Critical Thinking', aliases: ['critical thinking'] },
  { canonical: 'Time Management', aliases: ['time management'] },
  { canonical: 'Adaptability', aliases: ['adaptability', 'adaptable'] },
  { canonical: 'Creativity', aliases: ['creativity', 'creative thinking'] },
  { canonical: 'Negotiation', aliases: ['negotiation'] },
  { canonical: 'Presentation', aliases: ['presentation skills', 'presentation'] },
  { canonical: 'Mentoring', aliases: ['mentoring', 'mentorship'] },
];

/** Lowercase, strip punctuation and collapse whitespace for skill comparison. */
export function normalizeSkillToken(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[’']/g, '')
    .replace(/&/g, ' and ')
    .replace(/[-_./()[\]{}:,;]/g, ' ')
    .replace(/[^\p{L}\p{N}#+\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function patternForNormalized(normalized) {
  return new RegExp(`(?<![\\p{L}\\p{N}#+])${escapeRegExp(normalized)}(?![\\p{L}\\p{N}#+])`, 'u');
}

const aliasMap = new Map();
const canonicalKeyMap = new Map();
const definitions = SKILL_DEFINITIONS.map((definition) => {
  const key = normalizeSkillToken(definition.canonical);
  canonicalKeyMap.set(key, definition.canonical);
  for (const alias of [...definition.aliases, definition.canonical]) {
    const normalizedAlias = normalizeSkillToken(alias);
    if (normalizedAlias) aliasMap.set(normalizedAlias, key);
  }
  return {
    ...definition,
    key,
    components: definition.components || [],
    patterns: [...new Set([...definition.aliases, definition.canonical])]
      .map(normalizeSkillToken)
      .filter(Boolean)
      .map(patternForNormalized),
    caseSensitivePatterns: (definition.caseSensitive || []).map(
      (alias) => new RegExp(`\\b${escapeRegExp(alias)}\\b`, 'g')
    ),
  };
});

/**
 * Boundary-aware pattern for a skill key. Composite entries (for example
 * MERN Stack) also match their short aliases such as "MERN".
 */
export function skillPattern(key) {
  const normalized = canonicalSkillKey(key) || normalizeSkillToken(key);
  const entry = definitions.find((item) => item.key === normalized);
  if (entry) {
    return new RegExp(`(?:${entry.patterns.map((pattern) => pattern.source).join('|')})`, 'u');
  }
  return patternForNormalized(normalized);
}

for (const entry of definitions) {
  entry.components = entry.components.map(canonicalSkillKey);
}

export const SKILL_ENTRIES = definitions;

const compositeComponents = new Map(
  definitions.filter((entry) => entry.components.length).map((entry) => [entry.key, entry.components])
);
const componentParents = new Map();
for (const [composite, components] of compositeComponents) {
  for (const component of components) {
    if (!componentParents.has(component)) componentParents.set(component, []);
    componentParents.get(component).push(composite);
  }
}

/** True when this key represents a group of interchangeable skills. */
export function isCompositeSkill(key) {
  return compositeComponents.has(canonicalSkillKey(key));
}

/** Component keys that fully satisfy a composite requirement. */
export function componentsOf(key) {
  return compositeComponents.get(canonicalSkillKey(key)) || [];
}

/** Composite keys that a single component can contribute towards. */
export function parentsOf(key) {
  return componentParents.get(canonicalSkillKey(key)) || [];
}

/** Map any spelling ("JS", "React", "Mongo") to one stable comparison key. */
export function canonicalSkillKey(value) {
  const token = normalizeSkillToken(value);
  if (!token) return '';
  return aliasMap.get(token) || token;
}

/** Friendly label for a canonical key, falling back to the supplied value. */
export function canonicalSkillLabel(value) {
  const key = canonicalSkillKey(value);
  return canonicalKeyMap.get(key) || String(value || '').trim();
}

/** True when a normalised text contains the given skill key. */
export function hasSkillToken(normalizedText, key) {
  const normalizedKey = canonicalSkillKey(key);
  if (!normalizedKey) return false;
  if (skillPattern(normalizedKey).test(normalizedText)) return true;
  const components = componentsOf(normalizedKey);
  return (
    components.length > 0 &&
    components.every((component) => skillPattern(component).test(normalizedText))
  );
}

export function countSkillMatches(normalizedText, entry, { exclude = [] } = {}) {
  const excluded = new Set(exclude.map(normalizeSkillToken));
  let count = 0;
  for (const alias of [...new Set([...entry.aliases, entry.canonical])]) {
    const normalizedAlias = normalizeSkillToken(alias);
    if (!normalizedAlias || excluded.has(normalizedAlias)) continue;
    const pattern = patternForNormalized(normalizedAlias);
    const global = new RegExp(pattern.source, `${pattern.flags}g`);
    count += (normalizedText.match(global) || []).length;
  }
  return count;
}
