import { mount } from '@vue/test-utils'
import VueSound from '../components/VueSound'
import { describe, test, expect, afterEach, beforeEach } from '@jest/globals'

const players = []

function mountPlayer ( options = {} ) {
  const wrapper = mount( VueSound, options )
  players.push( wrapper )
  return wrapper
}

afterEach( () => {
  while ( players.length ) players.pop().unmount()
} )

function pressKey ( code ) {
  window.dispatchEvent( new KeyboardEvent( 'keydown', { code, bubbles: true } ) )
}

function stubMedia () {
  window.HTMLMediaElement.prototype.play = () => Promise.resolve()
  window.HTMLMediaElement.prototype.pause = () => {}
}

beforeEach( stubMedia )

function setDuration ( wrapper, seconds ) {
  Object.defineProperty( wrapper.vm.audio, 'duration', {
    configurable: true,
    value: seconds
  } )
  wrapper.vm.load()
}

describe('VueSound', () => {
  test('file prop works', () => {
    // test if the file prop works by using a blank base64 wav file
    const file = 'data:audio/wave;base64,UklGRjIAAABXQVZFZm10IBIAAAABAAEAQB8AAEAfAAABAAgAAABmYWN0BAAAAAAAAABkYXRhAAAAAA=='
    const wrapper = mountPlayer( {
      propsData: {
        file
      }
    } )
    // check if props were passed correctly
    expect(wrapper.vm.file).toEqual(file)
  })

  test('back 15 button works', () => {
    const wrapper = mountPlayer()
    // move the current time to 60 seconds so we can go back 15 seconds
    wrapper.vm.audio.currentTime = 60
    const div = wrapper.get('.player-back-15-icon')
    div.trigger('click')
    expect(wrapper.vm.audio.currentTime).toBe(45)
  })

  test('ahead 15 button works', () => {
    const wrapper = mountPlayer()
    // check that start/current time is 0
    expect(wrapper.vm.audio.currentTime).toBe(0)
    const div = wrapper.get('.player-ahead-15-icon')
    div.trigger('click')
    expect(wrapper.vm.audio.currentTime).toBe(15)
  })

  test('title prop works', () => {
    const wrapper = mountPlayer({
      propsData: {
        title: 'The Show'
      }
    })
    // check if props were passed correctly
    expect(wrapper.vm.title).toBe('The Show')
    const div = wrapper.find('.player-track-title')
    // check if title was rendered correctly
    expect(div.text()).toBe('The Show')
  })

  test('title-link prop works', () => {
    const wrapper = mountPlayer({
      propsData: {
        title: 'The Show',
        titleLink: 'http://www.titlelink.com'
      }
    })
    // check if props were passed correctly
    expect(wrapper.vm.title).toBe('The Show')
    expect(wrapper.vm.titleLink).toBe('http://www.titlelink.com')
    // check if link was rendered correctly
    const div = wrapper.find('.player-track-title-link')
    expect(div.attributes('href')).toBe('http://www.titlelink.com')
  })

  test('details prop works', () => {
    const wrapper = mountPlayer({
      propsData: {
        details: 'lorem ipsum dolor'
      }
    })
    // check if props were passed correctly
    expect(wrapper.vm.details).toBe('lorem ipsum dolor')
    const div = wrapper.find('.player-track-title-details')
    // check if title was rendered correctly
    expect(div.text()).toBe('lorem ipsum dolor')
  })

  test('details-link prop works', () => {
    const wrapper = mountPlayer({
      propsData: {
        details: 'lorem ipsum dolor',
        detailsLink: 'http://www.descriptionlink.com'
      }
    })
    // check if props were passed correctly
    expect(wrapper.vm.details).toBe('lorem ipsum dolor')
    expect(wrapper.vm.detailsLink).toBe('http://www.descriptionlink.com')
    // check if link was rendered correctly
    const div = wrapper.find('.player-track-title-details-link')
    expect(div.attributes('href')).toBe('http://www.descriptionlink.com')
  })

  test('mute button works', () => {
    const wrapper = mountPlayer()
    const div = wrapper.get('.player-volume-icon')
    div.trigger('click')
    expect(wrapper.vm.volume).toBe(0)
  })

  test('volume slider works', () => {
    const wrapper = mountPlayer()
    const slider = wrapper.find('#playerVolume')
    slider.setValue(30)
    expect(wrapper.vm.volume).toBe('30')
  })

  test('download button is not visible by default', () => {
    const wrapper = mountPlayer()
    expect(wrapper.vm.showDownload).toBe(false)
    const div = wrapper.find('.player-download-icon')
    expect(div.exists()).toBe(false)
  })

  test('download prop works', () => {
    const wrapper = mountPlayer({
      propsData: {
        showDownload: true
      }
    })
    expect(wrapper.vm.showDownload).toBe(true)
    const div = wrapper.find('.player-download-icon')
    expect(div.exists()).toBe(true)
  })

  test('livestream prop is false by default', () => {
    const wrapper = mountPlayer()
    expect(wrapper.vm.livestream).toBe(false)
    const div = wrapper.find('.track-info-livestream')
    expect(div.exists()).toBe(false)
  })

  test('livestream prop works', () => {
    const wrapper = mountPlayer({
      propsData: {
        livestream: true
      }
    })
    expect(wrapper.vm.livestream).toBe(true)
  })

  test('track progress is visible if livestream is set to false', () => {
    const wrapper = mountPlayer()
    expect(wrapper.vm.livestream).toBe(false)
    const div = wrapper.find('.player-track-progress')
    expect(div.exists()).toBe(true)
  })

  test('track progress is not visible if livestream is set to true', () => {
    const wrapper = mountPlayer({
      propsData: {
        livestream: true
      }
    })
    expect(wrapper.vm.livestream).toBe(true)
    const div = wrapper.find('.player-track-progress')
    expect(div.exists()).toBe(false)
  })

  test('track time is visible if livestream is set to false', () => {
    const wrapper = mountPlayer()
    expect(wrapper.vm.livestream).toBe(false)
    const div = wrapper.find('.player-track-time')
    expect(div.exists()).toBe(true)
  })

  test('track time is not visible if livestream is set to true', () => {
    const wrapper = mountPlayer({
      propsData: {
        livestream: true
      }
    })
    expect(wrapper.vm.livestream).toBe(true)
    const div = wrapper.find('.player-track-time')
    expect(div.exists()).toBe(false)
  })

  describe('isolated playback sessions', () => {
    test('progress percentages are 0, never NaN, when duration is 0', () => {
      const wrapper = mountPlayer()
      wrapper.vm.currentSeconds = 5
      wrapper.vm.buffered = 5
      expect(wrapper.vm.durationSeconds).toBe(0)
      expect(wrapper.vm.percentComplete).toBe(0)
      expect(wrapper.vm.percentBuffered).toBe(0)
      expect(wrapper.get('.player-track-seeker').attributes('style')).toContain('width: 0%')
    })

    test('progress percentages handle empty buffered ranges', () => {
      const wrapper = mountPlayer()
      setDuration(wrapper, 100)
      wrapper.vm.updateBuffered()
      expect(wrapper.vm.durationSeconds).toBe(100)
      expect(wrapper.vm.percentBuffered).toBe(0)
      expect(wrapper.vm.buffered).toBe(0)
    })

    test('keyboard shortcuts only act on the hovered instance', async () => {
      const first = mountPlayer({ attachTo: document.body, propsData: { file: 'a.mp3' } })
      const second = mountPlayer({ attachTo: document.body, propsData: { file: 'b.mp3' } })
      await second.find('.vue-sound').trigger('mouseenter')
      pressKey('Space')
      await first.vm.$nextTick()
      expect(second.vm.playing).toBe(true)
      expect(first.vm.playing).toBe(false)
    })

    test('keyboard shortcuts only act on the focused instance', async () => {
      const first = mountPlayer({ attachTo: document.body, propsData: { file: 'a.mp3' } })
      const second = mountPlayer({ attachTo: document.body, propsData: { file: 'b.mp3' } })
      await first.find('.vue-sound').trigger('focusin')
      pressKey('ArrowDown')
      await first.vm.$nextTick()
      expect(first.vm.volume).toBe(99)
      expect(second.vm.volume).toBe(100)
    })

    test('a destroyed instance never reacts to later shortcuts', async () => {
      const first = mountPlayer({ attachTo: document.body, propsData: { file: 'a.mp3' } })
      const second = mountPlayer({ attachTo: document.body, propsData: { file: 'b.mp3' } })
      await second.find('.vue-sound').trigger('mouseenter')
      second.unmount()
      pressKey('Space')
      await first.vm.$nextTick()
      expect(first.vm.playing).toBe(false)
    })

    test('changing the file resets progress, duration and buffered', async () => {
      const wrapper = mountPlayer({ propsData: { file: 'a.mp3' } })
      setDuration(wrapper, 200)
      wrapper.vm.currentSeconds = 42
      wrapper.vm.buffered = 80
      wrapper.vm.playing = true
      await wrapper.vm.$nextTick()
      expect(wrapper.vm.percentComplete).toBe(21)

      await wrapper.setProps({ file: 'b.mp3' })
      expect(wrapper.vm.currentSeconds).toBe(0)
      expect(wrapper.vm.durationSeconds).toBe(0)
      expect(wrapper.vm.buffered).toBe(0)
      expect(wrapper.vm.playing).toBe(false)
      expect(wrapper.vm.percentComplete).toBe(0)
      expect(wrapper.vm.percentBuffered).toBe(0)
    })

    test('a failed load clears the previous duration and stays interactive', () => {
      const wrapper = mountPlayer({ propsData: { file: 'a.mp3' } })
      setDuration(wrapper, 120)
      expect(wrapper.vm.durationSeconds).toBe(120)

      wrapper.vm.handleError()
      expect(wrapper.vm.durationSeconds).toBe(0)
      expect(wrapper.vm.currentSeconds).toBe(0)
      expect(wrapper.vm.buffered).toBe(0)
      expect(wrapper.vm.loaded).toBe(false)
      expect(() => wrapper.vm.togglePlay()).not.toThrow()
    })
  })
})
