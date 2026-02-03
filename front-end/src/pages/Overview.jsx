import WellMetricChart from "../components/wellChart.jsx"
import SectionCards from "../components/wellsCards.jsx"
import WellsTable from "../components/WellsTable"

const overView = () => {
  return (
    <div className="@container/main flex flex-col gap-6 w-full">
      <SectionCards />

      <div className="w-full">
        <WellMetricChart/>
      </div>

      <div className="w-full">
        <WellsTable/>
      </div>
    </div>
  )
}

export default overView
