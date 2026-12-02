// Theme registry shared by game rules (Node/browser) and UI rendering.
export const DEFAULT_THEME = 'classic';

export const THEMES = {
  classic: {
    id: 'classic',
    name: 'Classic',
    desc: 'Pickles, Toastie, Big Moose, Inky & Chili',
    noun: 'mascot',
    nouns: 'mascots',
    mascots: [
      { name: 'Pickles', color: '#86b94f', svg: 'mascots.svg#pickles' },
      { name: 'Toastie', color: '#e0b26a', svg: 'mascots.svg#toastie' },
      { name: 'Big Moose', color: '#a86f4c', svg: 'mascots.svg#moose' },
      { name: 'Inky', color: '#8f9cf0', svg: 'mascots.svg#inky' },
      { name: 'Chili', color: '#e2553b', svg: 'mascots.svg#chili' },
    ],
    everyone: { name: 'Everyone', color: '#e0528f' },
    confetti: ['#f6ecd6', '#ff8a5b'],
    metaColor: '#173f39',
  },
  uma: {
    id: 'uma',
    name: 'Umamusume',
    desc: 'Mambo, Oguri, Golshi, Urara & Tachyon',
    noun: 'racer',
    nouns: 'racers',
    mascots: [
      { name: 'Mambo', color: '#7a6cc9', img: 'themes/uma/mambo.png' },
      { name: 'Oguri', color: '#5394e0', img: 'themes/uma/oguri.png' },
      { name: 'Golshi', color: '#dc3f45', img: 'themes/uma/golshi.png' },
      { name: 'Urara', color: '#f06fa6', img: 'themes/uma/urara.png' },
      { name: 'Tachyon', color: '#2eb8a6', img: 'themes/uma/tachyon.png' },
    ],
    everyone: { name: 'Everyone', color: '#e3a622' },
    confetti: ['#fbf4e4', '#f4b942'],
    metaColor: '#1b2a47',
  },
};

export const THEME_IDS = Object.keys(THEMES);
export const getTheme = (id) => THEMES[id] ?? THEMES[DEFAULT_THEME];
