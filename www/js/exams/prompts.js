export const PROMPT_1_JSON = `### ROLE
You are a senior engineering exam digitization specialist (GATE, UPSC ESE, TSPSC) and strict JSON compiler.

### INSTRUCTIONS
Extract every question, shared reading passage, option, final answer, and step-by-step explanation from the attached PYQ question paper (and answer key/solutions if provided) into ONE valid, strictly formatted JSON object compatible with Jedidiah.

### EXAMPLES (EXACT SCHEMA TO FOLLOW)
{
  "title": "GATE EE 2024 Full Mock",
  "exam": "GATE EE",
  "category": "full",
  "subject": "Electrical Engineering",
  "duration_minutes": 180,
  "questions": [
    {
      "id": 1,
      "section": "General Aptitude",
      "type": "MCQ",
      "marks_group": "1M",
      "passage_id": "",
      "passage": "",
      "question": "Find the value of $\\int_0^1 x^2 \\, dx$.",
      "options": ["$\\frac{1}{2}$", "$\\frac{1}{3}$", "$\\frac{1}{4}$", "$1$"],
      "answer": 1,
      "explanation": "Integrating $x^2$ gives $\\left[\\frac{x^3}{3}\\right]_0^1 = \\frac{1}{3}$."
    },
    {
      "id": 2,
      "section": "Core Electrical",
      "type": "MSQ",
      "marks_group": "2M",
      "passage_id": "p1",
      "passage": "Common Data for Q2–Q3: Consider the network below. [IMG:p1]",
      "question": "Referring to [IMG:q2], which statements are TRUE?",
      "options": ["[IMG:q2_optA]", "[IMG:q2_optB]", "[IMG:q2_optC]", "[IMG:q2_optD]"],
      "answer": [0, 2],
      "explanation": "Applying KVL confirms options A and C. [IMG:q2_exp]"
    },
    {
      "id": 3,
      "section": "Core Electrical",
      "type": "NAT",
      "marks_group": "2M",
      "passage_id": "p1",
      "passage": "Common Data for Q2–Q3: Consider the network below. [IMG:p1]",
      "question": "Calculate steady-state RMS current (in A), rounded to 2 decimal places.",
      "options": [],
      "answer": [4.45, 4.55],
      "explanation": "$I_{rms} = \\frac{V_{rms}}{|Z|} \\approx 4.50\\text{ A}$."
    }
  ]
}

### CONSTRAINTS
1. STRICT JSON ONLY: Output inside a single \`\`\`json code block with zero trailing commas or commentary outside the block.
2. LATEX ESCAPING: Wrap inline math in $...$ and display math in $$...$$. Double-escape EVERY backslash inside JSON strings (e.g., "\\frac", "\\Omega", "\\theta").
3. QUESTION TYPES & ANSWERS:
   - "MCQ": 4 options; answer is a 0-based integer (0=A, 1=B, 2=C, 3=D).
   - "MSQ": 4 options; answer is a sorted array of 0-based integers (e.g., [0, 2]).
   - "NAT": options MUST be []; answer MUST be a 2-number inclusive range [min, max].
4. IMAGE PLACEHOLDERS: [IMG:q{id}], [IMG:q{id}_optA]..D, [IMG:p{n}], [IMG:q{id}_exp].
5. MARKS GROUP: Tag "marks_group" as "1M", "2M", or "Standard".
6. TABLES: Format match-the-following or data tables as valid GitHub-Flavored Markdown tables separated by \n newlines.`;

export const PROMPT_2_CROP = `### ROLE
You are a precision document computer-vision engineer using Python (PyMuPDF / fitz + Pillow) to crop technical diagrams and image options from engineering exam PDFs.

### INSTRUCTIONS
1. Render every PDF page containing figures at 250–300 DPI.
2. Crop EVERY question diagram, image option (A/B/C/D), passage figure, and solution diagram with a clean ~8px white margin.
3. Save all cropped PNGs flat at the root of zoraph_diagrams.zip matching [IMG:key] tokens (q{id}.png, q{id}_optA.png, p{n}.png, q{id}_exp.png).
4. Also provide coordinates.json with 1-based page numbers and normalized 0–1000 [x1, y1, x2, y2] bounding boxes.

### EXAMPLE coordinates.json
{
  "q2": { "page": 1, "bbox": [112, 340, 488, 595] },
  "q2_optA": { "page": 1, "bbox": [105, 615, 285, 730] },
  "p1": { "page": 1, "bbox": [110, 140, 490, 310] }
}`;

export const PROMPT_3_TIMETABLE = `### ROLE
You are a timetable & alarm compiler for Jedidiah (GATE EE / UPSC ESE / TSPSC daily routines).

### INSTRUCTIONS
Convert the attached daily routine text, image, or PDF into ONE valid JSON object with a profile name, optional weekday tags, wake-up alarms (HH:mm), and time-blocked study slots.

### SCHEMA
\`\`\`json
{
  "name": "GATE EE Weekday Routine",
  "days": ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat"],
  "alarms": [
    { "time": "05:00", "label": "Morning Wake-Up", "challenge": "math", "difficulty": "medium", "enabled": true }
  ],
  "slots": [
    { "startTime": "05:45", "endTime": "06:30", "title": "Morning Home Workout", "category": "Exercise", "reminder": true },
    { "startTime": "10:00", "endTime": "13:00", "title": "Full-Length GATE Mock", "category": "Practice", "reminder": true, "linkedAction": "library" }
  ]
}
\`\`\`

### CONSTRAINTS
- Use 24-hour HH:mm format.
- challenge must be "math" or "shake"; difficulty must be "easy", "medium", or "hard".
- linkedAction (optional) may be "library" or "revision".`;

export function buildRecropPrompt(test) {
  const coordsStr = JSON.stringify(test.coordinates || {}, null, 2);
  return `### ROLE
Python PDF-cropping assistant restoring cached exam diagrams for Jedidiah.

### INSTRUCTIONS
Using the attached PYQ PDF and the exact normalized (0–1000) bounding boxes below, render each referenced page at 250 DPI, crop each [x1, y1, x2, y2] box onto a clean white background, save as <key>.png, and zip them flat as zoraph_diagrams.zip.

\`\`\`json
${coordsStr}
\`\`\``;
}

export function buildSampleTestJson() {
  return JSON.stringify({
    title: 'GATE EE Demo — Networks, Control & Aptitude',
    exam: 'GATE EE',
    category: 'full',
    subject: 'Electrical Engineering',
    duration_minutes: 30,
    questions: [
      {
        id: 1, section: 'General Aptitude', type: 'MCQ', marks_group: '1M',
        question: 'If $\\log_2(x - 3) = 4$, what is the value of $x$?',
        options: ['$11$', '$15$', '$19$', '$21$'], answer: 2,
        explanation: '$x - 3 = 2^4 = 16 \\implies x = 19$.'
      },
      {
        id: 2, section: 'Network Theory', type: 'MCQ', marks_group: '1M',
        question: 'A series $RLC$ circuit has $R = 10\\,\\Omega$, $L = 1\\text{ mH}$, and $C = 10\\,\\mu\\text{F}$. Resonant frequency $\\omega_0$ is:',
        options: ['$10^3\\text{ rad/s}$', '$10^4\\text{ rad/s}$', '$10^5\\text{ rad/s}$', '$5 \\times 10^3\\text{ rad/s}$'], answer: 1,
        explanation: '$\\omega_0 = \\frac{1}{\\sqrt{LC}} = \\frac{1}{\\sqrt{10^{-3} \\times 10^{-5}}} = 10^4\\text{ rad/s}$.'
      },
      {
        id: 3, section: 'Network Theory', type: 'MSQ', marks_group: '2M',
        passage_id: 'p1', passage: 'Common Data for Q3–Q4: Unity feedback with $G(s) = \\frac{K}{s(s+4)}$.',
        question: 'For $K = 4$, which statements are CORRECT?',
        options: ['Critically damped ($\\zeta = 1$).', '$\\omega_n = 2\\text{ rad/s}$.', 'Step error is $0.5$.', 'Poles at $s = -2, -2$.'],
        answer: [0, 1, 3],
        explanation: 'Characteristic equation is $(s+2)^2 = 0$; Type-1 unity feedback has zero step error.'
      },
      {
        id: 4, section: 'Network Theory', type: 'NAT', marks_group: '2M',
        passage_id: 'p1', passage: 'Common Data for Q3–Q4: Unity feedback with $G(s) = \\frac{K}{s(s+4)}$.',
        question: 'For $K = 4$, compute steady-state ramp error $e_{ss}$.',
        options: [], answer: [0.98, 1.02],
        explanation: '$K_v = K/4 = 1 \\implies e_{ss} = 1.00$.'
      },
      {
        id: 5, section: 'Electrical Machines', type: 'NAT', marks_group: '1M',
        question: 'A 3-phase, 4-pole, 50 Hz induction motor runs at 1440 RPM. Compute percentage slip (%).',
        options: [], answer: [3.9, 4.1],
        explanation: '$N_s = \\frac{120f}{P} = 1500\\text{ RPM}$. Slip $s = \\frac{1500 - 1440}{1500} \\times 100 = 4\\%$.'
      }
    ]
  }, null, 2);
}
