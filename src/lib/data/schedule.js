// 直播排程資料來源。
//
// 填寫規則：
//   - id              : 該場唯一識別碼（隨意命名）
//   - startsAt        : 開播時間，ISO 格式含時區（建議用 +08:00 Taiwan）
//   - durationMinutes : 預計時長（分鐘）。網站會用「開始 ~ 開始+時長」判斷是否 LIVE
//   - title           : 直播標題
//   - platforms       : 字串陣列，例 ['YouTube', 'Twitch']（同步雙播時就兩個都填）
//   - tags            : 字串陣列，對應 streamTags.js 的 id；可同時掛多個
//                       例如 'game'、'code'、'karaoke'、'chat'、'art'、'3d'、'music'
//   - url             : 直播間連結（LIVE 時點 GO TO STREAM、上播前點 SET REMINDER 都連到這）
//   - archiveId       : （選填）對應 ARCHIVE section 的影片 id，之後可以做「直播結束後跳轉影片頁」
//   - tbd             : （選填）true 表示時間未定，網站顯示 'TBD' 取代具體時間；platforms/tags 可留空陣列
//
// 網站會自動：
//   - 抓「現在」所在那週（週一到週日）的場次排上 Schedule
//   - 對每場比對現在時間 → live / upcoming / past
//   - Hero 的 LIVE pill 也自動更新
//
// 過往的直播保留在這裡也沒關係，網站只會撈當週的。
export const SCHEDULE = [
  { id: 'v908',      startsAt: '2026-05-11T23:00:00+08:00', durationMinutes: 90,  title: '索尼克 英雄 Sonic Heroes #1',                platforms: ['YouTube', 'Twitch'], tags: ['game'], url: 'https://yutaii.run/v/908' },
  // 週二~週五 05-12~05-15 休息日（不放任何場次）
  { id: 'v909',      startsAt: '2026-05-16T23:30:00+08:00', durationMinutes: 90,  title: '明日方舟：終末地',                            platforms: ['YouTube', 'Twitch'], tags: ['game'], url: 'https://yutaii.run/v/909' },
  // 週日 05-17 休息日
  { id: 'v910',      startsAt: '2026-05-18T23:00:00+08:00', durationMinutes: 90,  title: '索尼克 英雄 Sonic Heroes #2',                platforms: ['YouTube', 'Twitch'], tags: ['game'], url: 'https://yutaii.run/v/910' },
  { id: 'v911',      startsAt: '2026-05-19T23:00:00+08:00', durationMinutes: 120, title: 'LM Studio Workshop',                          platforms: ['YouTube', 'Twitch'], tags: ['code'], url: 'https://yutaii.run/v/911' },
  // 週三~週六 05-20~05-23 休息日
  { id: 'v912',      startsAt: '2026-05-24T00:10:00+08:00', durationMinutes: 90,  title: '索尼克賽車 交叉世界',                        platforms: ['YouTube', 'Twitch'], tags: ['game'], url: 'https://yutaii.run/v/912' },
  // 週日 05-24 休息日
  { id: 'v913',      startsAt: '2026-05-25T23:00:00+08:00', durationMinutes: 90,  title: '索尼克 英雄 Sonic Heroes #3',                platforms: ['YouTube', 'Twitch'], tags: ['game'], url: 'https://yutaii.run/v/913' },
  { id: 'v914',      startsAt: '2026-05-26T23:00:00+08:00', durationMinutes: 90,  title: '死深 Die Deep',                              platforms: ['YouTube', 'Twitch'], tags: ['game'], url: 'https://yutaii.run/v/914' },
  // 週三~週五 05-27~05-29 休息日
  { id: 'v915',      startsAt: '2026-05-30T23:00:00+08:00', durationMinutes: 90,  title: '索尼克賽車 交叉世界 #59',                    platforms: ['YouTube', 'Twitch'], tags: ['game'], url: 'https://yutaii.run/v/915' },
  { id: 'v942',      startsAt: '2026-11-09T23:10:00+08:00', durationMinutes: 90,  title: '索尼克賽車 交叉世界 #72',                    platforms: ['YouTube', 'Twitch'], tags: ['game'], url: 'https://yutaii.run/v/942' },
  { id: 'v943',      startsAt: '2026-11-10T23:30:00+08:00', durationMinutes: 120, title: '動手做作業系統 BlueBolt OS',                platforms: ['YouTube', 'Twitch'], tags: ['code'], url: 'https://yutaii.run/v/943' },
  // 週三~週五 11-11~11-13 休息日
  { id: 'v944',      startsAt: '2026-11-14T23:30:00+08:00', durationMinutes: 90,  title: '索尼克賽車 交叉世界 #73',                    platforms: ['YouTube', 'Twitch'], tags: ['game'], url: 'https://yutaii.run/v/944' },
  // 週日 11-15 休息日
  { id: 'v945',      startsAt: '2026-11-17T23:30:00+08:00', durationMinutes: 120, title: '動手做作業系統 BlueBolt OS #2',             platforms: ['YouTube', 'Twitch'], tags: ['code'], url: 'https://yutaii.run/v/945' },
  { id: 'v946',      startsAt: '2026-11-23T23:30:00+08:00', durationMinutes: 90,  title: '索尼克賽車 交叉世界 #74',                    platforms: ['YouTube', 'Twitch'], tags: ['game'], url: 'https://yutaii.run/v/946' },
  { id: 'v947',      startsAt: '2026-11-24T23:30:00+08:00', durationMinutes: 120, title: '動手做作業系統 BlueBolt OS #3',             platforms: ['YouTube', 'Twitch'], tags: ['code'], url: 'https://yutaii.run/v/947' },
  { id: 'v948',      startsAt: '2026-11-30T23:30:00+08:00', durationMinutes: 90,  title: '索尼克賽車 交叉世界 #75',                    platforms: ['YouTube', 'Twitch'], tags: ['game'], url: 'https://yutaii.run/v/948' },
  { id: 'v949',      startsAt: '2026-12-01T23:30:00+08:00', durationMinutes: 120, title: '動手做作業系統 BlueBolt OS #4',             platforms: ['YouTube', 'Twitch'], tags: ['code'], url: 'https://yutaii.run/v/949' },
  { id: 'v950',      startsAt: '2026-12-05T23:30:00+08:00', durationMinutes: 90,  title: '索尼克賽車 交叉世界 #76',                    platforms: ['YouTube', 'Twitch'], tags: ['game'], url: 'https://yutaii.run/v/950' },
  { id: 'v951',      startsAt: '2026-12-07T23:00:00+08:00', durationMinutes: 90,  title: '彩地雷 Color Sweeper #2',                    platforms: ['YouTube', 'Twitch'], tags: ['game'], url: 'https://yutaii.run/v/951' },
  { id: 'v952',      startsAt: '2026-12-08T23:30:00+08:00', durationMinutes: 120, title: '動手做作業系統 BlueBolt OS #5',             platforms: ['YouTube', 'Twitch'], tags: ['code'], url: 'https://yutaii.run/v/952' },
  { id: 'v953',      startsAt: '2026-12-12T23:30:00+08:00', durationMinutes: 90,  title: '索尼克賽車 交叉世界 #77',                    platforms: ['YouTube', 'Twitch'], tags: ['game'], url: 'https://yutaii.run/v/953' },
  { id: 'v954',      startsAt: '2026-12-14T23:30:00+08:00', durationMinutes: 90,  title: '英勇紋章 Emblem of Valor',                platforms: ['YouTube', 'Twitch'], tags: ['game'], url: 'https://yutaii.run/v/954' },
  { id: 'v955',      startsAt: '2026-12-19T23:30:00+08:00', durationMinutes: 90,  title: '索尼克賽車 交叉世界 #78',                    platforms: ['YouTube', 'Twitch'], tags: ['game'], url: 'https://yutaii.run/v/955' },
  { id: 'v956',      startsAt: '2026-12-21T23:30:00+08:00', durationMinutes: 90,  title: '崩落之國 Where the Seeds Fall',                platforms: ['YouTube', 'Twitch'], tags: ['game'], url: 'https://yutaii.run/v/956' },
  { id: 'v957',      startsAt: '2026-12-28T23:30:00+08:00', durationMinutes: 90,  title: '索尼克賽車 交叉世界 #79',                    platforms: ['YouTube', 'Twitch'], tags: ['game'], url: 'https://yutaii.run/v/957' }
];
