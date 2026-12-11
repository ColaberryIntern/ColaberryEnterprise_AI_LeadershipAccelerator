/**
 * The channel as it really was on 2026-12-10, captured from the YouTube Data API: all 26 Shorts on
 * UCb23caPCK7xW8roOkr_iKRA published since August. Titles are reduced to ASCII (the originals carry
 * emoji) which changes nothing the classifier reads, and the view counts and ages are exactly as the
 * API returned them. This is the data the 2026-12-10 argument with Piyush was settled on, so it is
 * kept as a fixture rather than re-fetched: a test that reads the live channel would change its own
 * answer every week.
 */
export interface CapturedShort { id: string; title: string; views: number | null; ageDays: number }

export const CHANNEL_ID = 'UCb23caPCK7xW8roOkr_iKRA';
export const READ_AT = '2026-12-10T15:36:28.676Z';

export const CAPTURED_SHORTS: CapturedShort[] = [
  { id: 'csuo1AaqaAM', title: 'GTA 6 just got TOO realistic!', views: 49, ageDays: 1 },
  { id: '6WvZ9pKwJ4I', title: 'Monday morning. Hundreds of emails. One employee. TOTAL CHAOS!', views: 13, ageDays: 2 },
  { id: '_nOJJvXdyKA', title: 'Every office has a Linda until Linda goes on vacation!', views: 85, ageDays: 6 },
  { id: 'wnO1vVXx650', title: 'The system said SUCCESS. But the numbers were STILL WRONG.', views: 8, ageDays: 8 },
  { id: 'ohEwQMuPN1o', title: 'We\'re Going LIVE Today!', views: 12, ageDays: 9 },
  { id: 'ESEofoEppb4', title: 'This Thanksgiving, we\'re thankful for YOU!', views: 4, ageDays: 13 },
  { id: 'O5iftogeVHg', title: 'GTA 6 is here but GTA 7 in 2040?!', views: 1589, ageDays: 15 },
  { id: 'fh887HPCe80', title: 'When Jason shows up for a job interview with Donald as his reference!', views: 43, ageDays: 20 },
  { id: 'RdRCssTRm3I', title: 'AI News This Week | Biggest AI Updates, New Tools & Breakthroughs', views: 229, ageDays: 21 },
  { id: 'WZcZEN7SYN8', title: 'How to learn Ai?', views: 34, ageDays: 23 },
  { id: '2H1sEknRtDg', title: 'Start Learning Ai with Colaberry', views: 45, ageDays: 26 },
  { id: 'zfW2zUMWHBU', title: 'The future belongs to the people who know how to build with Ai #buildwithai', views: 13, ageDays: 28 },
  { id: 'Y97DrIn0qOM', title: 'Different types of Ai users. In which category do you fall in? #ai', views: 7, ageDays: 28 },
  { id: 'eURnXCFxtuM', title: 'Latest update from Claude is here. #ai #claude', views: 67, ageDays: 28 },
  { id: 'p1DlR2mCJyw', title: 'He learned Ai. Now hes fighting on a whole different level #aiinnovators #aifrontier', views: 9, ageDays: 28 },
  { id: 'K_P34Z85THo', title: 'Thanos snapped because you only use AI to write emails. #ai #colaberry', views: 17, ageDays: 28 },
  { id: 'DS47jZuWF0g', title: 'Anthropic investing $100 Million in Ai training. #artificialintelligence #ai #news', views: 46, ageDays: 62 },
  { id: 'qKvnQkahU-U', title: 'Raccoon getting promoted using AI. Start learning Ai with Colaberry . #ai #colaberry', views: 13, ageDays: 64 },
  { id: 'oyBEKJn_bpM', title: 'Learn AI workflows, not just prompts. Know more: https://training.colaberry.com/#AI #LearnAI', views: 15, ageDays: 69 },
  { id: 'sBfP9CyNe9Y', title: 'Start learning Ai with Colaberry . Visit: https://training.colaberry.com/ #ai #colaberry', views: 20, ageDays: 70 },
  { id: 'UfDOP1j8n8Q', title: 'Everyone Talks About AI But Where Do You Actually Start?', views: 31, ageDays: 83 },
  { id: 'YmreEFAD2_Q', title: 'AI Is Changing Your Job, Are You Ready? #entrepreneur #aitraining', views: 18, ageDays: 85 },
  { id: '0vGEO9Vziw8', title: 'Talking about AI will not change your business.Building with AI will.', views: 47, ageDays: 86 },
  { id: 'o0Pd4j4Temc', title: 'Why does one resume get attention and the other get ignored?', views: 15, ageDays: 89 },
  { id: 'Pa5J5T6MZok', title: 'Why did the junior employee get promoted first?', views: 51, ageDays: 91 },
  { id: 'Ja0zJZHTTm0', title: 'If you can scroll, you can start learning AI.', views: 102, ageDays: 122 },
];
