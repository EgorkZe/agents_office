// Заставка iOS для офиса на домашнем экране: apple-touch-startup-image под каждый экран iPhone/iPad (обе ориентации).
// Картинки — media/icons/splash-<ширина>x<высота>.png.
// Экран загрузки внутри страницы (BOOT) повторяет заставку — после неё нет рывка, пока офис получает данные.
const DEV = [[440, 956, 3], [402, 874, 3], [420, 912, 3], [430, 932, 3], [393, 852, 3], [390, 844, 3], [428, 926, 3], [414, 896, 3], [414, 896, 2], [375, 812, 3], [414, 736, 3], [375, 667, 2], [320, 568, 2],
  [1032, 1376, 2], [1024, 1366, 2], [834, 1194, 2], [820, 1180, 2], [834, 1112, 2], [810, 1080, 2], [768, 1024, 2], [744, 1133, 2]];
const TAGS = DEV.flatMap(([w, h, d]) =>
  ['portrait', 'landscape'].map((o) => {
    const [pw, ph] = o === 'portrait' ? [w * d, h * d] : [h * d, w * d];
    return `<link rel="apple-touch-startup-image" media="screen and (device-width: ${w}px) and (device-height: ${h}px) and (-webkit-device-pixel-ratio: ${d}) and (orientation: ${o})" href="/icons/splash-${pw}x${ph}.png">`;
  })
).join('');
// экран загрузки: те же иконка, подпись и пиксельная полоска, только полоска бежит
const BOOT_CSS = `<style>#boot{position:fixed;inset:0;z-index:100;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:0;background:#1c1e2c;color:#ececf1;font-family:-apple-system,system-ui,sans-serif;transition:opacity .35s ease}
#boot.gone{opacity:0;pointer-events:none}#boot .bi{width:min(30vw,30vh,180px);aspect-ratio:1;border-radius:23.5%;background:url(/icons/icon-512.png) center/cover;image-rendering:pixelated;box-shadow:0 0 0 calc(min(30vw,30vh,180px)*.06) #ffffff0d;margin-top:calc(min(100vw,100vh)*-.06)}
#boot .bt{margin-top:calc(min(100vw,100vh)*.05);font-weight:700;font-size:calc(min(100vw,100vh)*.058)}
#boot .bl{display:flex;gap:calc(min(100vw,100vh)*.013);margin-top:calc(min(100vw,100vh)*.045)}#boot .bl i{width:calc(min(100vw,100vh)*.022);height:calc(min(100vw,100vh)*.022);background:#ffffff24;animation:bootpx 1.05s steps(1) infinite}
#boot .bl i:nth-child(2){animation-delay:.15s}#boot .bl i:nth-child(3){animation-delay:.3s}#boot .bl i:nth-child(4){animation-delay:.45s}#boot .bl i:nth-child(5){animation-delay:.6s}#boot .bl i:nth-child(6){animation-delay:.75s}#boot .bl i:nth-child(7){animation-delay:.9s}
@keyframes bootpx{0%{background:#ffd166}15%{background:#ffffff59}30%,100%{background:#ffffff24}}#boot .bm{margin-top:18px;font-size:13px;opacity:0;transition:opacity .3s;min-height:1.3em}#boot.slow .bm{opacity:.6}</style>`;
const BOOT_HTML = '<div id="boot"><div class="bi"></div><div class="bt">Офис агентов</div><div class="bl"><i></i><i></i><i></i><i></i><i></i><i></i><i></i></div><div class="bm">Связываюсь с офисом…</div></div>' +
  '<script>setTimeout(function(){var b=document.getElementById("boot");b&&b.classList.add("slow")},6000)</script>';
module.exports = { TAGS, BOOT_CSS, BOOT_HTML };
