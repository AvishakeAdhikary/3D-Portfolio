/**
 * Single source of truth for every piece of text in the city.
 * Everything here is transcribed from Avishake Adhikary's CV — no embellishment.
 * Edit this file and the world, the map, the radar and the dossiers all follow.
 */

export const CONTACT_VISIBILITY = {
  email: true,
  phone: false,      // deliberately off — see `profile.phone` below
  linkedin: true,
  github: true,
};

export const profile = {
  name: 'Avishake Adhikary',
  initials: 'AA',
  role: 'Machine Learning Engineer | Industry Trainer',
  location: 'Kolkata, India',
  dob: '15th March 2001',
  email: 'avhishe.adhikary11@gmail.com',
  // The phone number is intentionally NOT stored in this repository. A public
  // page (and its git history) is a scraper's first stop. Everything that reads
  // this field is already guarded by CONTACT_VISIBILITY.phone; to use it on a
  // private build, put the number here and flip that flag to true.
  phone: '',
  linkedin: { handle: 'avishakeadhikary', url: 'https://www.linkedin.com/in/avishakeadhikary' },
  github: { handle: 'AvishakeAdhikary', url: 'https://github.com/AvishakeAdhikary' },
};

/** Repositories to keep out of the live GitHub feed (see `world/repos.js`). */
export const GITHUB_EXCLUDE = [
  'avishakeadhikary.github.io',   // the original portfolio
  'AvishakeAdhikary',             // profile-readme repo
  '3D-Portfolio',                 // this project
];

/* ── Employment ─────────────────────────────────────────────────────────── */

export const experience = [
  {
    id: 'minion',
    company: 'Minion Technologies',
    role: 'Machine Learning Engineer',
    period: 'June 2025 – Present',
    place: 'Kolkata, India',
    bullets: [
      'Develop and fine-tune medical AI and large language models using <b>PyTorch</b>, <b>LoRA/QLoRA</b> and <b>Unsloth</b> for healthcare-specific NLP and diagnostic applications.',
      'Adapt and optimize state-of-the-art open-source LLMs (<b>DeepSeek R1</b>, <b>Gemma</b>, <b>MedGemma-27B</b>) for domain-specific medical data understanding and inference.',
      'Quantize large-scale models (MedGemma-27B-IT) using <b>MXFP4</b> precision optimized for <b>NVIDIA Blackwell</b> architecture, improving inference efficiency on modern and edge hardware.',
      'Design and implement distributed training pipelines using HPC infrastructure and <b>Distributed Data Parallel (DDP)</b> across multi-GPU environments.',
      'Build and optimize data pipelines for large-scale medical datasets (<b>OpenFDA</b>, <b>ICD-11</b>), including automated extraction, preprocessing and validation.',
      'Enhance retrieval-augmented generation (<b>RAG</b>) systems by integrating domain-specific knowledge bases, achieving a <b>30% improvement</b> in retrieval latency and performance.',
      'Develop AI-powered content generation pipelines using open-source multimodal models (text, image, video), deployed on cloud infrastructure (<b>Scaleway</b>).',
    ],
    tags: ['PyTorch', 'LoRA / QLoRA', 'Unsloth', 'MedGemma-27B', 'DeepSeek R1', 'MXFP4', 'DDP', 'RAG', 'Scaleway'],
  },
  {
    id: 'bhavan',
    company: 'Bharatiya Vidya Bhavan',
    role: 'Computer Science Faculty',
    period: 'February 2025 – May 2025',
    place: '',
    bullets: [
      'Instructing BBA students in foundational computer science subjects, including <b>Graphics Design</b>, <b>SQL</b> and <b>Image Processing</b>, with a focus on both theoretical concepts and practical applications.',
      'Leading lab sessions for a class of <b>39 students</b>, providing hands-on experience and personalized support to enhance their technical skills.',
      'Grading assignments, projects and exams, offering constructive feedback to improve student performance and understanding.',
      'Developing engaging lesson plans and course materials tailored to the needs of diverse learners, fostering an interactive and inclusive classroom environment.',
    ],
    tags: ['Teaching', 'SQL', 'Image Processing', 'Graphics Design'],
  },
  {
    id: 'pts',
    company: 'PTS Consulting Services',
    role: 'Machine Learning Engineer | Graduate Engineer',
    period: 'August 2023',
    place: 'Kolkata, India',
    bullets: [
      'Optimized deep learning workflows by implementing the <b>VGG16</b> model, improving IDPUI project comparison accuracy by <b>15%</b>.',
      'Designed and deployed a secure <b>Single Sign-On (SSO)</b> system with <b>Okta</b>, enhancing authentication speed and user experience for the Yujj App.',
      'Spearheaded UI development for <b>KoyoX</b>, an AI job assistant, ensuring seamless integration with <b>OpenAI APIs</b> to deliver tailored job recommendations.',
      'Independently developed the full-stack architecture for an AI Job Assistant, integrating a custom knowledge base to increase data retrieval efficiency by <b>30%</b>.',
      'Conducted code reviews and implemented scalable solutions to reduce deployment time by <b>25%</b>.',
    ],
    tags: ['VGG16', 'Okta SSO', 'OpenAI API', 'Full-stack', 'Code review'],
  },
  {
    id: 'travarsa-2022',
    company: 'Travarsa Private Limited',
    role: 'Web Developer Intern',
    period: 'July 2022 – August 2022',
    place: 'Kolkata, India',
    bullets: [
      'Delivered a full-stack website for <b>MediFitServe</b>, improving user engagement by implementing responsive design and seamless file upload functionality.',
      'Conducted <b>SEO/SEM analysis</b>, increasing site traffic by <b>40%</b> through strategic keyword targeting and optimization.',
      'Streamlined deployment processes to custom hosting servers, reducing project completion time by <b>20%</b>.',
    ],
    tags: ['Full-stack', 'SEO / SEM', 'Deployment'],
  },
  {
    id: 'travarsa-2020',
    company: 'Travarsa Private Limited',
    role: 'Web Designer and Digital Marketing Analyst',
    period: 'April 2020 – June 2020',
    place: 'Kolkata, India',
    bullets: [
      'Engineered a user-centric full-stack website for <b>Guide Me Wide</b>, incorporating dynamic pop-ups and file upload capabilities, boosting user retention by <b>25%</b>.',
      'Designed and executed digital marketing campaigns, resulting in a <b>50% improvement</b> in search engine rankings.',
      'Automated deployment workflows to custom servers, enhancing site performance and accessibility.',
    ],
    tags: ['Web design', 'Digital marketing', 'Automation'],
  },
];

/* ── Education ──────────────────────────────────────────────────────────── */

export const education = [
  {
    degree: 'Masters in Computer Applications',
    school: 'Amity University Kolkata',
    period: 'September 2021 – June 2023',
    place: 'Kolkata, India',
    cgpa: '8.28',
    roles: ['Class Representative', 'Event Manager'],
  },
  {
    degree: 'Bachelors in Computer Applications',
    school: 'Amity University Kolkata',
    period: '2018 – 2021',
    place: 'Kolkata, India',
    cgpa: '8.21',
    roles: ['Class Representative', 'IT Club Admin'],
  },
];

/* ── Certificates ───────────────────────────────────────────────────────── */

export const certificates = [
  { name: 'AWS Computer Vision: Getting Started with GluonCV', issuer: 'AWS' },
  { name: 'Getting Started with AWS Machine Learning', issuer: 'AWS' },
  { name: 'Microsoft Certified: Data Analyst Associate with Power BI', issuer: 'Microsoft' },
  { name: 'Google Cloud Platform Fundamentals for AWS Professionals', issuer: 'Google Cloud' },
  { name: 'Industrial IoT on Google Cloud Platform', issuer: 'Google Cloud' },
];

/* ── Projects ───────────────────────────────────────────────────────────── */

export const projects = [
  {
    name: 'AI Job Assistant',
    period: 'November 2023 – present',
    bullets: [
      "Developed a full-stack AI solution utilizing <b>OpenAI's API</b> with a custom knowledge base, enhancing data retrieval efficiency by <b>30%</b>.",
      'Engineered both front-end and back-end systems, ensuring scalable and robust performance.',
    ],
    tags: ['OpenAI API', 'Full-stack', 'Knowledge base'],
  },
  {
    name: 'KoyoX — AI Job Assistant UI',
    period: 'November 2023 – present',
    bullets: [
      'Led the UI development of <b>KoyoX</b>, an AI-powered job assistant, ensuring seamless user experience and functional integration.',
    ],
    tags: ['UI', 'AI product'],
  },
  {
    name: 'Neural-Networks-From-Scratch',
    period: 'January 2024 – present',
    bullets: [
      'Built foundational neural networks, including derivatives, multi-layer perceptrons and a <b>GPT model with self-attention and a decoder-only architecture</b>.',
      'Designed specialized notebooks like <b>"NameWeave"</b>, which transitions from traditional models to neural networks, and <b>"GPT Tokenizer"</b>, focusing on text preprocessing and tokenization.',
    ],
    tags: ['GPT', 'Self-attention', 'MLP', 'Tokenization'],
  },
  {
    name: 'Yujj',
    period: 'October 2023 – present',
    bullets: [
      "Integrated <b>Okta's Single Sign-On (SSO)</b> for enhanced security and user authentication.",
      'Designed and implemented <b>QR code generation</b> for seamless data exchange and secure authentication processes.',
    ],
    tags: ['Okta SSO', 'QR', 'Security'],
  },
  {
    name: 'Text-To-Image Generator',
    period: 'May 2023',
    bullets: [
      'Developed a GUI application for image generation from text prompts using the <b>Stable Diffusion</b> pipeline.',
      'Managed dependencies, utilized <b>PyTorch</b> and integrated with a <b>HuggingFace API Token</b> for seamless functionality.',
    ],
    tags: ['Stable Diffusion', 'PyTorch', 'HuggingFace'],
  },
  {
    name: 'Face Recognition Flutter',
    period: 'February 2021',
    bullets: [
      'Built a full-stack application with <b>Dart</b> and integrated APIs like <b>MLVision</b>, FirebaseImage and FlutterCamera for robust face recognition.',
      'Enhanced performance using <b>GPU Delegates</b> and employed the PathProvider API for secure data storage.',
    ],
    tags: ['Flutter', 'Dart', 'MLVision', 'GPU Delegates'],
  },
  {
    name: 'Med-It-Yourself',
    period: 'June 2020 – July 2020',
    bullets: [
      'Designed a native <b>Android</b> health app featuring both user and provider interfaces.',
      'Integrated third-party APIs such as the <b>Google Maps API</b> for location-based services and <b>Glide</b> for efficient image handling.',
    ],
    tags: ['Android', 'Google Maps API', 'Glide'],
  },
];

/* ── Publications ───────────────────────────────────────────────────────── */

export const publications = [
  {
    title: 'Machine Learning (ML) and Blockchain for IoE: A Deep Insight into Framework, Security, and its Applications with Industrial IoE',
    publisher: 'Routledge — Taylor & Francis Group',
    date: '29th September 2023',
  },
  { title: 'Deep Learning for COVID-19', publisher: 'Springer International Publishing', date: '' },
  {
    title: 'Development on Risk based Information Security Standard for Adaptation of Blockchain enabled systems',
    publisher: 'Springer International Publishing', date: '',
  },
  {
    title: 'Design of an IoT-Based Mobile Healthcare Unit Using a Self-Regulated React.js Database and Arduino',
    publisher: 'Apple Academic Press', date: '',
  },
];

/* ── Skills ─────────────────────────────────────────────────────────────── */

export const skills = [
  { key: 'Programming',      color: '#f5c518', items: ['Python', 'Java', 'JavaScript (React.js, Angular)', 'C++', 'C', 'Flutter'] },
  { key: 'Machine Learning', color: '#46d4ff', items: ['Deep Neural Networks', 'PyTorch', 'TensorFlow', 'Stable Diffusion', 'Computer Vision'] },
  { key: 'Cloud',            color: '#5ef2a0', items: ['AWS', 'Azure', 'Google Cloud'] },
  { key: 'Data & APIs',      color: '#ff4f8b', items: ['MySQL', 'PostgreSQL', 'Firebase', 'SQLite', 'REST APIs', 'JSON', 'XML'] },
  { key: 'Web',              color: '#b18cff', items: ['Node.js (Express.js)', 'HTML', 'CSS', 'PHP'] },
  { key: 'Tooling',          color: '#ffa557', items: ['Git (CI/CD Pipelines)', 'Bitbucket', 'Unix', 'Shell Programming', 'Computer Architecture', 'Operating Systems', 'MS Office'] },
];

export const languages = [
  { name: 'English', level: 1.0 },
  { name: 'Bengali', level: 1.0 },
  { name: 'Hindi',   level: 1.0 },
  { name: 'German',  level: 0.28 },
  { name: 'Spanish', level: 0.28 },
];

/* ── Loading-screen trivia (all verifiable from the CV above) ───────────── */

export const loadingTips = [
  'Every building, texture and sound in this city is generated in your browser at runtime. Nothing is downloaded as an art asset.',
  'Avishake quantizes MedGemma-27B-IT to MXFP4 precision, tuned for NVIDIA Blackwell hardware.',
  'Four published works: Routledge — Taylor &amp; Francis, two with Springer, and one with Apple Academic Press.',
  'The GPT built in "Neural-Networks-From-Scratch" uses self-attention and a decoder-only architecture — written from first principles.',
  'Masters in Computer Applications at 8.28 CGPA; Bachelors at 8.21. Class Representative for both.',
  'RAG systems tuned with domain-specific knowledge bases gave a 30% improvement in retrieval latency.',
  'A class of 39 BBA students at Bharatiya Vidya Bhavan — SQL, Image Processing and Graphics Design.',
  'Five languages spoken: English, Bengali, Hindi, plus German and Spanish.',
  'Okta Single Sign-On and QR-based authentication shipped in the Yujj app.',
  'Distributed training across multi-GPU HPC infrastructure using PyTorch DDP.',
  'Physics here is Rapier compiled to WebAssembly. Push a crate — it is a real rigid body.',
  'Certified across AWS, Microsoft Power BI and Google Cloud — five certificates in total.',
];

/* ── Scoring ────────────────────────────────────────────────────────────── */

export const SCORE = {
  district: 500,
  pickup: 250,
  shard: 150,          // live GitHub repositories
  completionBonus: 1500,
};
