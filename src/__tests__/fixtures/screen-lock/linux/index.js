// Real output of sources/linux/screen-lock/<desktop>.sh, captured in Ubuntu
// 24.04, Debian 12 and Kali containers after changing each setting. GNOME's
// first case is the whole output, to parse real output with every other key
// in it; the rest keep only the lines the reader uses. Cases with no captured
// output (an XFCE switch or delay, MATE's lock-enabled, KDE's Timeout=0)
// change one value of a captured case. Returns what kmd saves:
// { <screen key>: <raw output> }.
const FIXTURES = {
  gnome: require('./gnome.json'),
  kde: require('./kde.json'),
  cinnamon: require('./cinnamon.json'),
  mate: require('./mate.json'),
  xfce: require('./xfce.json')
}

export const linuxFixture = (kind, name) => {
  const screen = {}
  Object.entries(FIXTURES[kind][name]).forEach(([key, lines]) => {
    screen[key] = lines.join('\n')
  })
  return screen
}
