import { NextRequest, NextResponse } from 'next/server'
import { getMyRequests, GetRequestsFilters } from '@/server-actions/requests'

export async function GET(request: NextRequest) {
  try {
    const searchParams = request.nextUrl.searchParams

    const filters: GetRequestsFilters = {
      status: searchParams.get('status') || undefined,
      statuses: searchParams.getAll('statuses').length > 0
        ? searchParams.getAll('statuses')
        : undefined,
      unitId: searchParams.get('unitId') || undefined,
      requesterId: searchParams.get('requesterId') || undefined,
      dateFrom: searchParams.get('dateFrom') || undefined,
      dateTo: searchParams.get('dateTo') || undefined,
      search: searchParams.get('search') || undefined,
      wrStatus: (searchParams.get('wrStatus') as GetRequestsFilters['wrStatus']) || undefined,
    }

    const requests = searchParams.get('projection') === 'summary'
      ? await getMyRequests(filters, 'summary')
      : await getMyRequests(filters)
    return NextResponse.json(requests)
  } catch (error) {
    console.error('Error fetching requests:', error)
    return NextResponse.json(
      { error: 'Failed to fetch requests' },
      { status: 500 }
    )
  }
}
