import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import '../i18n'
import { ErrorState } from '../components/ui'
import { ApiError } from '../lib/api'
import { SourceChip, SourceCtx } from '../pages/staff/context'

describe('SourceChip', () => {
  it('opens the cited location in the source panel', async () => {
    const open = vi.fn()
    render(<SourceCtx.Provider value={open}><SourceChip s={{ evidence_id: 'E03', location: 'rows 4-5' }} /></SourceCtx.Provider>)
    await userEvent.click(screen.getByRole('button', { name: /open source e03 rows 4-5/i }))
    expect(open).toHaveBeenCalledWith(expect.objectContaining({ evidence_id: 'E03', loc_type: 'row', start: 4, end: 5 }))
  })
})

describe('ErrorState', () => {
  it('shows the API message and a retry action', async () => {
    const retry = vi.fn()
    render(<ErrorState error={new ApiError(503, 'timeout', 'Gemini did not respond in time.', { retryable: true })} onRetry={retry} />)
    expect(screen.getByText(/did not respond in time/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /retry/i }))
    expect(retry).toHaveBeenCalled()
  })
})
