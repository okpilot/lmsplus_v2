import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { PrivacyPolicyContent } from './privacy-policy-content'

describe('PrivacyPolicyContent', () => {
  it('renders the Privacy Policy heading', () => {
    render(<PrivacyPolicyContent />)
    expect(screen.getByRole('heading', { level: 1, name: 'Privacy Policy' })).toBeInTheDocument()
  })

  it('renders all 10 sections', () => {
    render(<PrivacyPolicyContent />)
    const h2s = screen.getAllByRole('heading', { level: 2 })
    expect(h2s).toHaveLength(10)
  })

  it('renders the DPO contact email', () => {
    render(<PrivacyPolicyContent />)
    const dpoLinks = screen.getAllByRole('link', { name: 'dpo@lmsplus.eu' })
    expect(dpoLinks.length).toBeGreaterThanOrEqual(1)
    expect(dpoLinks[0]).toHaveAttribute('href', 'mailto:dpo@lmsplus.eu')
  })

  it('every h2 keeps pt-stack', () => {
    render(<PrivacyPolicyContent />)
    for (const h of screen.getAllByRole('heading', { level: 2 })) expect(h).toHaveClass('pt-stack')
  })

  it('h3s are level 3 with text-label and not text-label-strong', () => {
    render(<PrivacyPolicyContent />)
    const h3s = screen.getAllByRole('heading', { level: 3 })
    expect(h3s).toHaveLength(5)
    for (const h of h3s) {
      expect(h).toHaveClass('text-label')
      expect(h).not.toHaveClass('text-label-strong')
    }
  })

  it('mailto anchors stay plain anchors', () => {
    render(<PrivacyPolicyContent />)
    for (const a of screen.getAllByRole('link', { name: /@lmsplus\.eu$/ })) {
      expect(a.getAttribute('href')).toMatch(/^mailto:/)
      expect(a).not.toHaveAttribute('data-slot', 'link')
    }
  })

  it('names the date of birth, its purpose, its changes, its time limit and who sees it', () => {
    render(<PrivacyPolicyContent />)
    const text = document.body.textContent
    expect(text).toContain('identify you in training and exam records')
    expect(text).toContain('Changes of your name and date of birth:')
    expect(text).toContain('are kept as long as these records')
    expect(text).toContain('only you and the administrators of your training organisation')
  })
})
