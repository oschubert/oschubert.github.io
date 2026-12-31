// Тексты витрины. Разметка и поведение — в /shared/project.js, поэтому здесь
// только данные: словари и список кадров.
//
// GIF-файлы кладутся в img/ и добавляются в MEDIA:
//   { src: 'img/01-first.gif', cap: 'shot1' }
// Пока файлов нет, галерея рисует заглушки и ничего не запрашивает.
import { initProjectPage } from '/shared/project.js';

const dict = {
  en: {
    back_home: 'Creative Universe',
    kicker: 'App',
    lede: 'One sentence about what this app does for its owner.',
    open: 'Open the app →',
    all: 'All apps',
    m_status: 'Status', m_status_v: 'In progress',
    m_platform: 'Platform', m_platform_v: 'Web, installable',
    m_data: 'Your data', m_data_v: 'Device + your Google Drive',
    m_lang: 'Languages',
    feat_h: 'What it does',
    f1_h: 'First thing', f1_p: 'What the person sees first.',
    f2_h: 'Second thing', f2_p: 'What happens next.',
    f3_h: 'Third thing', f3_p: 'Where the data goes.',
    shots_h: 'Screens', shots_hint: 'Short GIFs of the real app.',
    shot1: 'First screen', shot2: 'Second screen', shot3: 'Third screen',
    shot_empty: 'GIF coming',
    final_h: 'Try it',
    final_p: 'It runs in the browser and can be installed on your phone.',
    open2: 'Open Template app →',
    nav_impressum: 'Impressum', nav_datenschutz: 'Datenschutz', footer_legal: 'Legal',
  },
  de: {
    back_home: 'Creative Universe',
    kicker: 'App',
    lede: 'Ein Satz dazu, was diese App für ihren Besitzer tut.',
    open: 'App öffnen →',
    all: 'Alle Apps',
    m_status: 'Status', m_status_v: 'In Arbeit',
    m_platform: 'Plattform', m_platform_v: 'Web, installierbar',
    m_data: 'Deine Daten', m_data_v: 'Gerät + dein Google Drive',
    m_lang: 'Sprachen',
    feat_h: 'Was sie macht',
    f1_h: 'Erstens', f1_p: 'Was man zuerst sieht.',
    f2_h: 'Zweitens', f2_p: 'Was danach passiert.',
    f3_h: 'Drittens', f3_p: 'Wohin die Daten gehen.',
    shots_h: 'Bildschirme', shots_hint: 'Kurze GIFs der echten App.',
    shot1: 'Erster Bildschirm', shot2: 'Zweiter Bildschirm', shot3: 'Dritter Bildschirm',
    shot_empty: 'GIF folgt',
    final_h: 'Ausprobieren',
    final_p: 'Läuft im Browser und lässt sich auf dem Handy installieren.',
    open2: 'Template app öffnen →',
    nav_impressum: 'Impressum', nav_datenschutz: 'Datenschutz', footer_legal: 'Rechtliches',
  },
  ru: {
    back_home: 'Creative Universe',
    kicker: 'Приложение',
    lede: 'Одно предложение о том, что приложение делает для владельца.',
    open: 'Открыть приложение →',
    all: 'Все приложения',
    m_status: 'Статус', m_status_v: 'В работе',
    m_platform: 'Платформа', m_platform_v: 'Веб, устанавливается',
    m_data: 'Ваши данные', m_data_v: 'Устройство + ваш Google Диск',
    m_lang: 'Языки',
    feat_h: 'Что оно делает',
    f1_h: 'Первое', f1_p: 'Что видно сразу.',
    f2_h: 'Второе', f2_p: 'Что происходит дальше.',
    f3_h: 'Третье', f3_p: 'Куда уходят данные.',
    shots_h: 'Экраны', shots_hint: 'Короткие гифки настоящего приложения.',
    shot1: 'Первый экран', shot2: 'Второй экран', shot3: 'Третий экран',
    shot_empty: 'Гифка будет',
    final_h: 'Попробовать',
    final_p: 'Работает в браузере и ставится на телефон.',
    open2: 'Открыть Template app →',
    nav_impressum: 'Impressum', nav_datenschutz: 'Datenschutz', footer_legal: 'Правовое',
  },
};

const MEDIA = [];
const SHOTS = ['shot1', 'shot2', 'shot3'];

initProjectPage({ dict, media: MEDIA, shots: SHOTS });
