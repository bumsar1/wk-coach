// Hidden page that only plays pronunciation audio for the review break.
const audio = document.getElementById('a');
chrome.runtime.onMessage.addListener((msg) => {
  if (!msg || msg.target !== 'wkc-offscreen') return false;
  if (msg.type === 'play' && /^https:\/\//.test(msg.url || '')) {
    audio.pause();
    audio.src = msg.url;
    audio.currentTime = 0;
    audio.play().catch(() => {});
  }
  return false;
});
