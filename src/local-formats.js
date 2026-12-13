const { FORMATS, mediaType } = require('./protocol')

const QUICKTIME = 'video/quicktime'
const LOCAL_FORMATS = { ...FORMATS, [QUICKTIME]: ['video', ['mov']] }

function localMediaType(file) {
  return mediaType(file, LOCAL_FORMATS)
}

module.exports = { QUICKTIME, LOCAL_FORMATS, localMediaType }
